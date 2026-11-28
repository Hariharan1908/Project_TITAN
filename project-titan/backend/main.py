"""Project TITAN local backend: health, chat (Ollama) and speech-to-text (Faster-Whisper).

Built on Starlette (the library underneath FastAPI). Listens on 127.0.0.1 only.
It has no endpoint that sends, deletes or executes anything.
"""
import asyncio
import json
import logging
import os
import tempfile
import threading
import urllib.error
import urllib.request

from starlette.applications import Starlette
from starlette.concurrency import run_in_threadpool
from starlette.datastructures import UploadFile
from starlette.middleware import Middleware
from starlette.middleware.cors import CORSMiddleware
from starlette.middleware.trustedhost import TrustedHostMiddleware
from starlette.requests import Request
from starlette.responses import JSONResponse
from starlette.routing import Route

OLLAMA_URL = os.getenv("OLLAMA_URL", "http://127.0.0.1:11434").rstrip("/")
OLLAMA_MODEL = os.getenv("OLLAMA_MODEL", "qwen2.5:3b")
WHISPER_MODEL = os.getenv("WHISPER_MODEL", "small")
ALLOWED_ORIGINS = [o.strip() for o in os.getenv(
    "TITAN_ORIGINS",
    "http://localhost:5173,http://127.0.0.1:5173,http://localhost:1420,"
    "tauri://localhost,http://tauri.localhost",
).split(",") if o.strip()]
MAX_AUDIO_BYTES = 20 * 1024 * 1024
MAX_CHAT_BYTES = 512 * 1024
MAX_MESSAGE_CHARS = 8000
SYSTEM_PROMPT = (
    "You are TITAN, a local planning assistant. Reply in the language the user writes in "
    "(English or Tamil). You can only discuss, analyse and draft. You cannot send messages, "
    "change calendars, run commands or perform any action, and you must never claim you did."
)

log = logging.getLogger("titan")
_whisper = None
_whisper_lock = threading.Lock()


class ApiError(Exception):
    def __init__(self, status: int, detail: str):
        super().__init__(detail)
        self.status, self.detail = status, detail


def ollama(path: str, payload: dict | None = None, timeout: float = 120) -> dict:
    data = json.dumps(payload).encode() if payload is not None else None
    req = urllib.request.Request(OLLAMA_URL + path, data=data, headers={"Content-Type": "application/json"})
    # Ignore system proxy settings: Ollama is a local service.
    opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
    try:
        with opener.open(req, timeout=timeout) as response:
            result = json.load(response)
    except urllib.error.HTTPError as error:
        if error.code == 404:
            raise ApiError(503, f"Model '{OLLAMA_MODEL}' is not installed. Run: ollama pull {OLLAMA_MODEL}") from error
        raise ApiError(502, f"Ollama returned HTTP {error.code}.") from error
    except TimeoutError as error:
        raise ApiError(504, "Ollama took too long to reply. Try a shorter message.") from error
    except (urllib.error.URLError, OSError) as error:
        if isinstance(getattr(error, "reason", None), TimeoutError):
            raise ApiError(504, "Ollama took too long to reply. Try a shorter message.") from error
        raise ApiError(503, "Cannot reach Ollama. Start the Ollama app, then try again.") from error
    except ValueError as error:
        raise ApiError(502, "Ollama sent an unreadable response.") from error
    if not isinstance(result, dict):
        raise ApiError(502, "Ollama sent an unexpected response.")
    return result


def whisper_status() -> str:
    if _whisper is not None:
        return "ready"
    try:
        import faster_whisper  # noqa: F401
    except Exception:
        return "unavailable"
    return "not_loaded"


def health_info() -> dict:
    running = model_ready = False
    try:
        names = [m.get("name", "") for m in ollama("/api/tags", timeout=2).get("models", [])]
        running = True
        wanted = OLLAMA_MODEL if ":" in OLLAMA_MODEL else OLLAMA_MODEL + ":latest"
        model_ready = wanted in names
    except ApiError:
        pass
    return {"status": "healthy", "ollama": running, "model_ready": model_ready,
            "model": OLLAMA_MODEL, "whisper": whisper_status()}


async def health(_: Request):
    return JSONResponse(await run_in_threadpool(health_info))


async def read_limited(request: Request, limit: int, message: str) -> bytes:
    body = bytearray()
    async for chunk in request.stream():
        body.extend(chunk)
        if len(body) > limit:
            raise ApiError(413, message)
    return bytes(body)


async def chat(request: Request):
    if not request.headers.get("content-type", "").startswith("application/json"):
        raise ApiError(415, "Send the message as JSON.")
    raw = await read_limited(request, MAX_CHAT_BYTES, "The conversation is too large. Clear the chat and try again.")
    try:
        body = json.loads(raw)
    except ValueError as error:
        raise ApiError(400, "Invalid JSON.") from error
    if not isinstance(body, dict):
        raise ApiError(422, "Expected a JSON object.")
    message, history = body.get("message"), body.get("history", [])
    if not isinstance(message, str) or not message.strip():
        raise ApiError(422, "Message is empty.")
    if len(message) > MAX_MESSAGE_CHARS:
        raise ApiError(422, f"Message is longer than {MAX_MESSAGE_CHARS} characters.")
    if not isinstance(history, list):
        raise ApiError(422, "History must be a list.")
    messages = [{"role": "system", "content": SYSTEM_PROMPT}]
    for item in history[-20:]:
        if (not isinstance(item, dict) or item.get("role") not in ("user", "assistant")
                or not isinstance(item.get("text"), str)):
            raise ApiError(422, "Each history item needs a role (user or assistant) and text.")
        messages.append({"role": item["role"], "content": item["text"][:MAX_MESSAGE_CHARS]})
    messages.append({"role": "user", "content": message.strip()})
    result = await run_in_threadpool(ollama, "/api/chat", {"model": OLLAMA_MODEL, "messages": messages, "stream": False})
    reply = (result.get("message") or {}).get("content")
    if not isinstance(reply, str) or not reply.strip():
        raise ApiError(502, "The model returned an empty reply. Please try again.")
    return JSONResponse({"reply": reply.strip(), "model": OLLAMA_MODEL, "engine": "ollama"})


def get_whisper():
    global _whisper
    if _whisper is None:
        try:
            from faster_whisper import WhisperModel
        except Exception as error:
            raise ApiError(503, "Faster-Whisper is not installed correctly. Run the backend setup again.") from error
        try:
            _whisper = WhisperModel(WHISPER_MODEL, device="cpu", compute_type="int8")
        except Exception as error:
            log.exception("Whisper model load failed")
            raise ApiError(503, "Could not load the Whisper model. The first run needs internet to download it.") from error
    return _whisper


def run_transcription(path: str, language: str) -> dict:
    with _whisper_lock:  # one transcription at a time keeps memory use predictable
        model = get_whisper()
        try:
            segments, info = model.transcribe(path, language=language, vad_filter=True)
            text = " ".join(segment.text.strip() for segment in segments).strip()
        except TypeError as error:
            log.exception("Decoder error")
            if "metadata_errors" in str(error):
                raise ApiError(500, 'Incompatible PyAV version. In the backend folder run: pip install "av>=11,<19"') from error
            raise ApiError(500, "Transcription failed. See the backend window for details.") from error
        except Exception as error:
            log.exception("Transcription failed")
            raise ApiError(400, "Could not read this recording. Please record it again.") from error
    if not text:
        raise ApiError(422, "No speech was detected. Please try speaking again.")
    return {"text": text, "language": info.language,
            "language_probability": info.language_probability, "model": WHISPER_MODEL}


async def transcribe(request: Request):
    too_big = "Recording is larger than 20 MB."
    limit = MAX_AUDIO_BYTES + 64 * 1024  # room for multipart headers
    body = await read_limited(request, limit, too_big)

    async def replay():
        return {"type": "http.request", "body": body, "more_body": False}

    try:
        form = await Request(request.scope, replay).form(max_files=1, max_fields=4)
    except Exception as error:
        raise ApiError(400, "Invalid upload.") from error
    try:
        upload, language = form.get("file"), form.get("language", "en")
        if not isinstance(upload, UploadFile):
            raise ApiError(422, "No audio file was uploaded.")
        if language not in ("en", "ta"):
            raise ApiError(422, "Language must be en or ta.")
        audio = await upload.read()
        if not audio:
            raise ApiError(422, "The recording is empty.")
        if len(audio) > MAX_AUDIO_BYTES:
            raise ApiError(413, too_big)
        suffix = os.path.splitext(upload.filename or "")[1].lower()
        if suffix not in (".webm", ".ogg", ".mp4", ".wav", ".mp3", ".m4a"):
            raise ApiError(415, "Unsupported audio format.")
    finally:
        await form.close()
    handle, path = tempfile.mkstemp(suffix=suffix)
    try:
        with os.fdopen(handle, "wb") as temp:
            temp.write(audio)
        task = asyncio.ensure_future(run_in_threadpool(run_transcription, path, language))
        return JSONResponse(await asyncio.shield(task))
    finally:
        try:
            os.remove(path)
        except OSError:
            log.warning("Could not delete temporary file %s", path)


async def on_api_error(_: Request, error: ApiError):
    return JSONResponse({"detail": error.detail}, status_code=error.status)


class OriginGuard:
    """Reject browser requests coming from websites that are not TITAN."""

    def __init__(self, app):
        self.app = app

    async def __call__(self, scope, receive, send):
        if scope["type"] == "http":
            origin = dict(scope["headers"]).get(b"origin")
            if origin and origin.decode("latin-1") not in ALLOWED_ORIGINS:
                await JSONResponse({"detail": "Origin not allowed."}, status_code=403)(scope, receive, send)
                return
        await self.app(scope, receive, send)


app = Starlette(
    routes=[Route("/health", health), Route("/chat", chat, methods=["POST"]),
            Route("/transcribe", transcribe, methods=["POST"])],
    middleware=[
        Middleware(TrustedHostMiddleware, allowed_hosts=["127.0.0.1", "localhost"]),
        Middleware(OriginGuard),
        Middleware(CORSMiddleware, allow_origins=ALLOWED_ORIGINS, allow_methods=["GET", "POST"], allow_headers=["Content-Type"]),
    ],
    exception_handlers={ApiError: on_api_error},
)

if __name__ == "__main__":
    import uvicorn

    uvicorn.run(app, host="127.0.0.1", port=int(os.getenv("TITAN_PORT", "8000")))
