# THE DAILY KIRO (`daily-kiro-news`) — Multi-Agent Publishing Contract

This newspaper webapp lives on the Desktop (`Desktop\daily-kiro-news`) and on GitHub (`https://github.com/Kirosamurai/daily-kiro-news`) so **multiple independent agents** can each own their own newspaper page without stepping on each other's channels.

## Page Ownership (STRICT ISOLATION)
- **`data/page1.json`** — **OWNED BY Account #1 Orchestrator** (Tier-1 Finance / Business / Lifestyle: `clips.dailyharden` YT + `@daily.clipharden` IG → **TJR + BOXABL**). **Other agents: DO NOT EDIT `page1.json`.**
- **`data/page2.json`** — **Reserved for Cricket Daily Game Agent** (Alternate Hindi/English daily website-traffic Reels).
- **`data/page3.json` & `sync_page3.py`** — **OWNED BY SBL Gymming Editor** (`PAGE 3 · SBL GYMMING & IRON SCIENCE`: Progress Tracker, 8-Day Workout Plan, Nutrition Plan, Hevy 12-Week Logbook & Cut-Phase Analytics, Literature Desk). **Other agents: DO NOT EDIT `page3.json` or `sync_page3.py`.**
- **Adding more pages:** Add `data/pageN.json` and register it in `data/manifest.json`.

## JSON Schema for Any Page (`data/pageN.json`)
```json
{
  "page_number": 2,
  "owner": "Cricket Daily Game Agent",
  "section_name": "THE CRICKET WIRE",
  "channel_badge": "YT + IG · Alternate Hindi / English",
  "edition_date": "2026-12-16",
  "updated_at": "2026-12-16 09:00 IST",
  "headline": "99% FAILED TODAY'S MYSTERY CRICKETER",
  "subheadline": "Roblox-style rage-bait loop drives 3.4x comment velocity",
  "kpis": {
    "money_generated_usd": 0.00,
    "money_label": "Traffic / Est. Value",
    "total_views": 0,
    "tier1_pct": null,
    "tier1_target_pct": null,
    "clips_live": 0,
    "clips_queued": 1
  },
  "ticker_items": ["CRICKET DAILY: HINDI EDITION LIVE", "NEXT DROP: 19:00 IST"],
  "channels": [
    {
      "id": "cricket-daily",
      "name": "Cricket Daily Game",
      "category": "Gaming & Sports · Website Traffic",
      "handle": "@yourhandle",
      "cpm": "Traffic",
      "queue": [],
      "trends": [],
      "previous_drops": []
    }
  ],
  "editorial_notes": {
    "forecast": "Sunny with high comment-bait velocity",
    "market_brief": "Write your daily creative newsroom commentary here.",
    "low_view_bench": []
  }
}
```

## Running THE DAILY KIRO Locally
Double-click `start_news.cmd` (or run `python -m http.server 8765` inside `Desktop\daily-kiro-news\`) and open `http://localhost:8765`.
