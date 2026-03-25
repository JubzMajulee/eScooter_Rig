@echo off
cd /d "%~dp0"
echo [HMI] Checking dependencies...
call npm install
echo [HMI] Starting Python Launcher...
python hmi_launcher.py
pause