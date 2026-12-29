@echo off
rem TrashLords – egyszeru helyi szerver inditasa (Python szukseges)
cd /d "%~dp0"
echo TrashLords: http://localhost:8000  (leallitas: Ctrl+C)
start "" cmd /c "timeout /t 1 >nul & start http://localhost:8000/"
python -m http.server 8000
