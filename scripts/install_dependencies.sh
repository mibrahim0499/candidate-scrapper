#!/bin/bash

echo "Installing required dependencies..."
echo ""

# Get the directory where the script is located
cd "$(dirname "$0")"

# Activate virtual environment if it exists
if [ -d "venv" ]; then
    echo "Activating virtual environment..."
    source venv/bin/activate
elif [ -d ".venv" ]; then
    echo "Activating virtual environment..."
    source .venv/bin/activate
fi

echo ""
echo "Installing flask-cors..."
pip install flask-cors

echo ""
echo "Installing cryptography..."
pip install cryptography

echo ""
echo "Done! All dependencies installed."
echo ""
echo "You can now run the backend with:"
echo "  python scraper_api.py"
echo ""

