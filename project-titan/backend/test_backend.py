"""Backend tests using stand-ins for Ollama and Whisper. Run: python test_backend.py"""
import json, os, sys, threading, time, types, urllib.error, urllib.request, uuid
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

seen = {}
class FakeOllama(BaseHTTPRequestHandler):
    def reply(self, data):
        body = json.dumps(data).encode(); self.send_response(200); self.end_headers(); self.wfile.write(body)
    def do_GET(self): self.reply({"models": [{"name": "qwen2.5:3b"}]})
    def do_POST(self):
        seen["chat"] = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
        self.reply({"message": {"content": "Here is your plan."}})
    def log_message(self, *a): pass

fake = ThreadingHTTPServer(("127.0.0.1", 0), FakeOllama)
threading.Thread(target=fake.serve_forever, daemon=True).start()
os.environ["OLLAMA_URL"] = f"http://127.0.0.1:{fake.server_port}"

class FakeModel:
    def __init__(self, *a, **k): pass
    def transcribe(self, path, language, vad_filter):
        seen["path"] = path
        data = open(path, "rb").read()
        if data == b"bad": raise ValueError("corrupt")
        if data == b"old": raise TypeError("open() got an unexpected keyword argument 'metadata_errors'")
        words = [] if data == b"silence" else [types.SimpleNamespace(text=" hello ")]
        return iter(words), types.SimpleNamespace(language=language, language_probability=1.0)
sys.modules["faster_whisper"] = types.SimpleNamespace(WhisperModel=FakeModel)

import uvicorn, main
server = uvicorn.Server(uvicorn.Config(main.app, host="127.0.0.1", port=8765, log_level="critical"))
threading.Thread(target=server.run, daemon=True).start()
while not server.started: time.sleep(0.05)
opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
main.log.disabled = True

def call(path, data=None, headers={}):
    try:
        with opener.open(urllib.request.Request("http://127.0.0.1:8765" + path, data, headers), timeout=15) as r:
            return r.status, json.load(r)
    except urllib.error.HTTPError as e:
        raw = e.read()
        try: return e.code, json.loads(raw)
        except ValueError: return e.code, {}
def chat(obj): return call("/chat", json.dumps(obj).encode(), {"Content-Type": "application/json"})
def audio(content, lang="en", name="a.webm"):
    b = uuid.uuid4().hex
    body = (f'--{b}\r\nContent-Disposition: form-data; name="language"\r\n\r\n{lang}\r\n--{b}\r\n'
            f'Content-Disposition: form-data; name="file"; filename="{name}"\r\n\r\n').encode() + content + f"\r\n--{b}--\r\n".encode()
    return call("/transcribe", body, {"Content-Type": f"multipart/form-data; boundary={b}"})

passed = 0
def check(label, ok):
    global passed
    assert ok, label
    passed += 1; print("PASS", label)

s, d = call("/health"); check("health", s == 200 and d["status"] == "healthy" and d["model_ready"])
s, d = chat({"message": " hi ", "history": [{"role": "user", "text": "a"}] * 30}); check("chat reply", s == 200 and d["reply"])
check("history limited to 20", len(seen["chat"]["messages"]) == 22)
check("empty message", chat({"message": "  "})[0] == 422)
check("bad history", chat({"message": "x", "history": [{"role": "system", "text": "x"}]})[0] == 422)
check("invalid JSON", call("/chat", b"{", {"Content-Type": "application/json"})[0] == 400)
check("non-JSON type", call("/chat", b"x", {"Content-Type": "text/plain"})[0] == 415)
check("foreign website blocked", call("/health", headers={"Origin": "https://evil.example"})[0] == 403)
check("TITAN origin allowed", call("/health", headers={"Origin": "http://localhost:5173"})[0] == 200)
for lang in ("en", "ta"):
    s, d = audio(b"ok", lang); check(f"transcribe {lang}", s == 200 and d["text"] == "hello" and d["language"] == lang)
check("temp file removed", not os.path.exists(seen["path"]))
check("silence", audio(b"silence")[0] == 422)
check("corrupt audio", audio(b"bad")[0] == 400)
check("temp file removed after failure", not os.path.exists(seen["path"]))
s, d = audio(b"old"); check("PyAV error explained", s == 500 and "av>=11,<19" in d["detail"])
check("empty audio", audio(b"")[0] == 422)
check("wrong language", audio(b"ok", "fr")[0] == 422)
check("wrong format", audio(b"ok", name="a.exe")[0] == 415)
check("over 20 MB", audio(b"0" * (main.MAX_AUDIO_BYTES + 1))[0] in (413,))
fake.shutdown(); fake.server_close()
s, d = chat({"message": "hi"}); check("Ollama stopped", s == 503 and "Ollama" in d["detail"])
check("health reports Ollama down", call("/health")[1]["ollama"] is False)
server.should_exit = True
print(f"{passed} checks passed")
