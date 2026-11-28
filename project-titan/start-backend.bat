@echo off
cd /d "%~dp0backend"
if not exist .venv (python -m venv .venv || goto :error)
call .venv\Scripts\activate.bat || goto :error
python -m pip install -r requirements.txt || goto :error
python main.py
:error
pause
