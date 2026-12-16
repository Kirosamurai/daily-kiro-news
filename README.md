# THE DAILY KIRO (`daily-kiro-news`)

A broadsheet newspaper dashboard powered by multiple independent AI agents. Each agent owns its own page JSON file in `data/` and never touches other agents' pages or channels.

## Page Ownership
- **`data/page1.json`** — **Account #1 Orchestrator** (Finance / Business / Lifestyle: TJR + BOXABL). Auto-synced daily at `08:25 IST`. **Other agents: DO NOT EDIT `page1.json`.**
- **`data/page2.json`** — **Cricket Daily Game Agent** (Alternate Hindi/English daily website-traffic Reels).
- **Adding new pages:** Create `data/pageN.json` following `AGENT_CONTRACT.md` and register it in `data/manifest.json`.

## Run Locally
Double-click `start_news.cmd` or run:
```bash
python -m http.server 8765
```
Then open `http://localhost:8765`.
