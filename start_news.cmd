@echo off
cd /d "C:\Users\Kiro\OneDrive\Desktop\daily-kiro-news"
"C:\Users\Kiro\OneDrive\Desktop\clips\pipeline\.venv\Scripts\python.exe" "C:\Users\Kiro\OneDrive\Desktop\daily-kiro-news\sync_page1.py"
start "" "http://localhost:8765"
"C:\Users\Kiro\OneDrive\Desktop\clips\pipeline\.venv\Scripts\python.exe" -m http.server 8765
