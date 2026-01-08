@echo off
echo Installing required dependencies...
echo.

cd /d %~dp0

echo Activating virtual environment...
call venv\Scripts\activate.bat

echo.
echo Installing flask-cors...
pip install flask-cors

echo.
echo Installing cryptography...
pip install cryptography

echo.
echo Done! All dependencies installed.
echo.
echo You can now run the backend with:
echo python scraper_api.py
echo.
pause

