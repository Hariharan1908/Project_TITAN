# Project TITAN

Local planning assistant: React frontend, Python backend, Ollama chat, Faster-Whisper voice.

## Install once
1. Python 3.11 or 3.12 (on Windows tick "Add Python to PATH")
2. Node.js LTS (22 or newer)
3. Ollama, then run: `ollama pull qwen2.5:3b`

## Start
Windows: double-click `start-backend.bat`, then `start-frontend.bat`.
Mac/Linux: `./start-backend.sh` and, in a second terminal, `./start-frontend.sh`.
Open http://localhost:5173. Keep both windows open.

The first start downloads packages, and the first voice message downloads the Whisper model,
so both need internet and take a few minutes.

## Status shown at the top
| Status | What to do |
|---|---|
| Ready | Nothing. Voice model loads on first use. |
| Disconnected | Start the backend |
| Ollama offline | Start the Ollama app |
| Model missing | `ollama pull qwen2.5:3b` |
| Voice unavailable | Delete `backend/.venv` and start the backend again |

## Check your setup
- `cd backend`, activate `.venv`, run `python test_backend.py` (uses stand-ins, not real models)
- `cd frontend`, run `npm run typecheck` and `npm run build`
- Send one chat message, then one English and one Tamil voice message

## Settings (environment variables)
`OLLAMA_MODEL`, `OLLAMA_URL`, `WHISPER_MODEL` (default `small`), `TITAN_PORT`, `TITAN_ORIGINS`;
frontend: `VITE_API_BASE`.

## Limits
- TITAN cannot send, change or execute anything. There is no action endpoint, so no approval queue yet.
- Workspace data is stored in the browser. Export it from Settings before changing browser or address.
- Gmail is not connected. Google Calendar is Google's read-only embed.
