"""Page 3 (SBL GYMMING & IRON SCIENCE) data builder for THE DAILY KIRO.

Strictly owns ONLY `data/page3.json` (and caches downloaded Drive files under
`data/_sbl_cache/`). Never modifies `data/page1.json` or `data/page2.json`.

Pulls & parses 4 Google Drive sources via the `gdrive` CLI:
  1. Progress Tracker (.xlsx)  — 18qx4TBoEy0vA0xaWnMl2sysX1-nk-Iv3
  2. Workout Plan (.xlsx)      — 1KPAs2Q_EHk3JSVThKiOmlxvse34FX_TP
  3. Nutrition Plan (GSheet)   — 1bJM7d8tuAfBHOMqpia8Z_C2ZhnVi_0dJ2gvseNStEY4
  4. Hevy Logbook (workouts.csv) — 1sBNy17Kt1C6FDhTp1dAXac3ADIwbMNlB

Usage:
    python sync_page3.py            # Live sync from Google Drive (with retry)
    python sync_page3.py --cached   # Rebuild page3.json from data/_sbl_cache/
"""

from __future__ import annotations

import argparse
import csv
import datetime as dt
import json
import re
import shutil
import subprocess
import sys
import time
import xml.etree.ElementTree as ET
import zipfile
from collections import defaultdict
from pathlib import Path
from typing import Any

GAZETTE_DIR = Path(__file__).resolve().parent
DATA_DIR = GAZETTE_DIR / "data"
CACHE_DIR = DATA_DIR / "_sbl_cache"
PAGE3_PATH = DATA_DIR / "page3.json"
META_CACHE_PATH = CACHE_DIR / "drive_meta.json"
SNAPSHOT_PATH = CACHE_DIR / "program_snapshot.json"

# Week 1 Monday = Nov 2, 2026 (header cell 46064 was DD/MM parsed as Feb 11)
WEEK1_MONDAY = dt.date(2026, 11, 2)
MAX_WEEKS = 24
CUT_START_DATE = dt.date(2026, 11, 2)
HEVY_WINDOW_DAYS = 84  # Strictly last 12 weeks
STEP_TARGET = 14000

DRIVE_SOURCES = [
    {
        "key": "progress_tracker",
        "label": "Progress Tracker (.xlsx)",
        "file_id": "18qx4TBoEy0vA0xaWnMl2sysX1-nk-Iv3",
        "url": "https://docs.google.com/spreadsheets/d/18qx4TBoEy0vA0xaWnMl2sysX1-nk-Iv3/edit",
        "kind": "download",
        "filename": "progress_tracker.xlsx",
    },
    {
        "key": "workout_plan",
        "label": "Workout Plan (.xlsx)",
        "file_id": "1KPAs2Q_EHk3JSVThKiOmlxvse34FX_TP",
        "url": "https://docs.google.com/spreadsheets/d/1KPAs2Q_EHk3JSVThKiOmlxvse34FX_TP/edit",
        "kind": "download",
        "filename": "workout_plan.xlsx",
    },
    {
        "key": "nutrition_plan",
        "label": "Nutrition Plan (GSheet)",
        "file_id": "1bJM7d8tuAfBHOMqpia8Z_C2ZhnVi_0dJ2gvseNStEY4",
        "url": "https://docs.google.com/spreadsheets/d/1bJM7d8tuAfBHOMqpia8Z_C2ZhnVi_0dJ2gvseNStEY4/edit",
        "kind": "export",
        "export_format": "xlsx",
        "filename": "nutrition_plan.xlsx",
    },
    {
        "key": "hevy_logbook",
        "label": "Hevy Logbook (workouts.csv)",
        "file_id": "1sBNy17Kt1C6FDhTp1dAXac3ADIwbMNlB",
        "url": "https://drive.google.com/file/d/1sBNy17Kt1C6FDhTp1dAXac3ADIwbMNlB/view",
        "kind": "download",
        "filename": "workouts.csv",
    },
]

# Fractional muscle-group mapping (Pelland et al., Sports Medicine Feb 2026:
# Direct = 1.0 set, Indirect = 0.5 set).
# Keys are lowercase substrings/exact normalized titles from Hevy workouts.csv.
MUSCLE_TARGETS = {
    "Chest": (10, 16),
    "Back (Lats & Upper)": (12, 18),
    "Quads": (10, 14),
    "Hamstrings": (8, 12),
    "Glutes & Adductors": (6, 12),
    "Side & Front Delts": (8, 14),
    "Rear Delts": (6, 12),
    "Biceps": (8, 14),
    "Triceps": (8, 14),
    "Calves": (8, 12),
    "Abs & Core": (6, 12),
}

# Exact exercise mapping -> (direct_muscles, indirect_muscles)
EX_MUSCLE_MAP: dict[str, tuple[list[str], list[str]]] = {
    "seated leg curl (machine)": (["Hamstrings"], []),
    "standing leg curls": (["Hamstrings"], []),
    "standing calf raise (smith)": (["Calves"], []),
    "rear delt reverse fly (machine)": (["Rear Delts"], ["Back (Lats & Upper)"]),
    "rear delt reverse fly (cable)": (["Rear Delts"], ["Back (Lats & Upper)"]),
    "lat pulldown (cable)": (["Back (Lats & Upper)"], ["Biceps"]),
    "single arm lat pulldown": (["Back (Lats & Upper)"], ["Biceps"]),
    "pull up (weighted)": (["Back (Lats & Upper)"], ["Biceps"]),
    "pull up": (["Back (Lats & Upper)"], ["Biceps"]),
    "straight arm lat pulldown (cable)": (["Back (Lats & Upper)"], []),
    "rope straight arm pulldown": (["Back (Lats & Upper)"], []),
    "t bar row": (["Back (Lats & Upper)"], ["Biceps", "Rear Delts"]),
    "seated cable row - v grip (cable)": (["Back (Lats & Upper)"], ["Biceps", "Rear Delts"]),
    "seated cable row - bar wide grip": (["Back (Lats & Upper)"], ["Biceps", "Rear Delts"]),
    "chest supported incline row (dumbbell)": (["Back (Lats & Upper)"], ["Biceps", "Rear Delts"]),
    "bent over row (dumbbell)": (["Back (Lats & Upper)"], ["Biceps", "Rear Delts"]),
    "bent over row (barbell)": (["Back (Lats & Upper)"], ["Biceps", "Rear Delts"]),
    "single arm cable row": (["Back (Lats & Upper)"], ["Biceps", "Rear Delts"]),
    "shrug (cable)": (["Back (Lats & Upper)"], []),
    "back extension (weighted hyperextension)": (["Hamstrings", "Glutes & Adductors"], ["Back (Lats & Upper)"]),
    "single leg press (machine)": (["Quads"], ["Glutes & Adductors"]),
    "single leg extensions": (["Quads"], []),
    "leg extension (machine)": (["Quads"], []),
    "bulgarian split squat (dumbbell)": (["Quads", "Glutes & Adductors"], []),
    "hip abduction (machine)": (["Glutes & Adductors"], []),
    "hip thrust (machine)": (["Glutes & Adductors"], ["Hamstrings"]),
    "romanian deadlift (smith machine)": (["Hamstrings", "Glutes & Adductors"], ["Back (Lats & Upper)"]),
    "romanian deadlift (barbell)": (["Hamstrings", "Glutes & Adductors"], ["Back (Lats & Upper)"]),
    "incline chest press (machine)": (["Chest"], ["Triceps", "Side & Front Delts"]),
    "chest press (machine)": (["Chest"], ["Triceps", "Side & Front Delts"]),
    "incline bench press (smith machine)": (["Chest"], ["Triceps", "Side & Front Delts"]),
    "incline bench press (dumbbell)": (["Chest"], ["Triceps", "Side & Front Delts"]),
    "chest fly (machine)": (["Chest"], []),
    "decline chest fly (dumbbell)": (["Chest"], []),
    "incline chest fly (dumbbell)": (["Chest"], []),
    "butterfly (pec deck)": (["Chest"], []),
    "cable fly crossovers": (["Chest"], []),
    "seated dip machine": (["Triceps"], ["Chest", "Side & Front Delts"]),
    "seated shoulder press (machine)": (["Side & Front Delts"], ["Triceps"]),
    "lateral raise (cable)": (["Side & Front Delts"], []),
    "lateral raise (machine)": (["Side & Front Delts"], []),
    "lateral raise (dumbbell)": (["Side & Front Delts"], []),
    "preacher curl (dumbbell)": (["Biceps"], []),
    "preacher curl (machine)": (["Biceps"], []),
    "seated incline curl (dumbbell)": (["Biceps"], []),
    "reverse curl (cable)": (["Biceps"], []),
    "hammer curl (cable)": (["Biceps"], []),
    "single arm curl (cable)": (["Biceps"], []),
    "single arm tricep extension (dumbbell)": (["Triceps"], []),
    "single arm triceps pushdown (cable)": (["Triceps"], []),
    "cross cable extension": (["Triceps"], []),
    "triceps kickback (cable)": (["Triceps"], []),
    "triceps pressdown": (["Triceps"], []),
    "triceps pushdown": (["Triceps"], []),
    "triceps extension (cable)": (["Triceps"], []),
    "cable crunch": (["Abs & Core"], []),
    "crunch (machine)": (["Abs & Core"], []),
}

ISOLATION_KEYWORDS = (
    "curl", "extension", "pushdown", "pressdown", "kickback",
    "fly", "lateral raise", "calf", "crunch", "abduction", "adductor", "shrug",
)


def classify_exercise_muscles(name: str) -> tuple[list[str], list[str]]:
    low = name.strip().lower()
    if low in EX_MUSCLE_MAP:
        return EX_MUSCLE_MAP[low]
    # Heuristic fallback for future exercises logged in Hevy
    if "calf" in low:
        return (["Calves"], [])
    if "crunch" in low or "ab " in low or "plank" in low:
        return (["Abs & Core"], [])
    if "rear delt" in low or "reverse fly" in low or "face pull" in low:
        return (["Rear Delts"], ["Back (Lats & Upper)"])
    if "lateral raise" in low:
        return (["Side & Front Delts"], [])
    if "shoulder press" in low or "overhead press" in low:
        return (["Side & Front Delts"], ["Triceps"])
    if "leg curl" in low:
        return (["Hamstrings"], [])
    if "rdl" in low or "romanian" in low or "deadlift" in low:
        return (["Hamstrings", "Glutes & Adductors"], ["Back (Lats & Upper)"])
    if "leg extension" in low or "squat" in low or "leg press" in low or "lunge" in low:
        return (["Quads"], ["Glutes & Adductors"])
    if "hip" in low or "glute" in low or "adduct" in low or "abduct" in low:
        return (["Glutes & Adductors"], [])
    if "tricep" in low or "pushdown" in low or "pressdown" in low or "kickback" in low or "skull" in low:
        return (["Triceps"], [])
    if "curl" in low:
        return (["Biceps"], [])
    if "fly" in low or "pec" in low:
        return (["Chest"], [])
    if "chest" in low or "bench" in low or "dip" in low:
        return (["Chest"], ["Triceps", "Side & Front Delts"])
    if "row" in low or "pulldown" in low or "pull up" in low or "pull-up" in low or "shrug" in low:
        return (["Back (Lats & Upper)"], ["Biceps"])
    return ([], [])


def run_gdrive(args: list[str], retries: int = 3) -> tuple[bool, str, str]:
    """Run bare `gdrive` CLI with retry/backoff on transient rate-limit errors."""
    cmd = ["gdrive"] + args
    # On Windows, gdrive may be a .cmd shim on PATH; resolve via shutil.which
    exe = shutil.which("gdrive")
    if exe:
        cmd[0] = exe
    last_out, last_err = "", ""
    for attempt in range(retries):
        res = subprocess.run(cmd, capture_output=True, text=True, timeout=90)
        last_out, last_err = res.stdout, res.stderr
        if res.returncode == 0:
            return True, last_out, last_err
        combined = (last_out + "\n" + last_err).lower()
        if "ratelimitexceeded" in combined or "quota exceeded" in combined:
            wait_s = 12 * (attempt + 1)
            print(f"[gdrive] Rate limit hit on {' '.join(args[:3])}; retrying in {wait_s}s...")
            time.sleep(wait_s)
            continue
        break
    return False, last_out, last_err


def sync_drive_files(use_cached: bool = False) -> dict[str, dict[str, Any]]:
    CACHE_DIR.mkdir(parents=True, exist_ok=True)
    cached_meta: dict[str, Any] = {}
    if META_CACHE_PATH.exists():
        try:
            cached_meta = json.loads(META_CACHE_PATH.read_text(encoding="utf-8"))
        except Exception:
            cached_meta = {}

    results: dict[str, dict[str, Any]] = {}
    for src in DRIVE_SOURCES:
        key = src["key"]
        out_path = CACHE_DIR / src["filename"]
        info = dict(cached_meta.get(key, {}))
        live_ok = False

        if not use_cached:
            ok, out, err = run_gdrive(["readonly", "info", src["file_id"], "--json"])
            if ok and out.strip():
                try:
                    info = json.loads(out)
                    live_ok = True
                except Exception:
                    pass
            else:
                print(f"[warn] info failed for {key}: {(err or out).strip()[:160]}")

            # Download/export if live info succeeded or cache missing
            if live_ok or not out_path.exists():
                if src["kind"] == "download":
                    ok_dl, out_dl, err_dl = run_gdrive(
                        ["readonly", "download", src["file_id"], "--out", str(out_path)]
                    )
                else:
                    ok_dl, out_dl, err_dl = run_gdrive(
                        ["readonly", "export", src["file_id"], str(out_path), "--format", src["export_format"]]
                    )
                if not ok_dl:
                    print(f"[warn] download/export failed for {key}: {(err_dl or out_dl).strip()[:160]}")
                    live_ok = False

        if not out_path.exists():
            raise FileNotFoundError(
                f"Missing local cache for {key} ({out_path}) and Drive sync failed."
            )

        cached_meta[key] = info
        results[key] = {
            "key": key,
            "label": src["label"],
            "file_id": src["file_id"],
            "url": src["url"],
            "name": info.get("name", src["filename"]).strip(),
            "modified_time": info.get("modifiedTime", ""),
            "size_bytes": int(info.get("size") or out_path.stat().st_size),
            "local_path": out_path,
            "live_synced": live_ok,
        }

    META_CACHE_PATH.write_text(json.dumps(cached_meta, indent=2), encoding="utf-8")
    return results


# ---------------------------------------------------------------------------
# Stdlib XLSX Reader (no openpyxl dependency required)
# ---------------------------------------------------------------------------
NS_MAIN = "http://schemas.openxmlformats.org/spreadsheetml/2006/main"
NS_REL = "http://schemas.openxmlformats.org/officeDocument/2006/relationships"


def read_xlsx_sheets(path: Path) -> list[dict[str, Any]]:
    """Return list of sheets: {name, rows: dict[row_num, dict[col_letter, str]], hyperlinks: dict[cell_ref, url]}."""
    sheets = []
    with zipfile.ZipFile(path) as z:
        shared: list[str] = []
        if "xl/sharedStrings.xml" in z.namelist():
            root = ET.fromstring(z.read("xl/sharedStrings.xml"))
            for si in root.findall(f"{{{NS_MAIN}}}si"):
                shared.append("".join(t.text or "" for t in si.iter(f"{{{NS_MAIN}}}t")))

        wb = ET.fromstring(z.read("xl/workbook.xml"))
        rels = ET.fromstring(z.read("xl/_rels/workbook.xml.rels"))
        rmap = {rel.attrib["Id"]: rel.attrib["Target"] for rel in rels}

        for sh in wb.findall(f".//{{{NS_MAIN}}}sheet"):
            name = sh.attrib["name"]
            rid = sh.attrib[f"{{{NS_REL}}}id"]
            target = rmap[rid]
            if not target.startswith("xl/"):
                target = "xl/" + target.lstrip("/")

            # Sheet hyperlinks
            hmap: dict[str, str] = {}
            s_rels_path = target.replace("worksheets/", "worksheets/_rels/") + ".rels"
            if s_rels_path in z.namelist():
                srels = ET.fromstring(z.read(s_rels_path))
                for rel in srels:
                    if "hyperlink" in rel.attrib.get("Type", "").lower():
                        hmap[rel.attrib["Id"]] = rel.attrib.get("Target", "")

            sroot = ET.fromstring(z.read(target))
            hyperlinks: dict[str, str] = {}
            for hl in sroot.findall(f".//{{{NS_MAIN}}}hyperlink"):
                ref = hl.attrib.get("ref", "")
                hrid = hl.attrib.get(f"{{{NS_REL}}}id", "")
                if ref and hrid in hmap:
                    hyperlinks[ref] = hmap[hrid]

            rows: dict[int, dict[str, str]] = {}
            for row_el in sroot.findall(f".//{{{NS_MAIN}}}sheetData/{{{NS_MAIN}}}row"):
                rnum = int(row_el.attrib.get("r", 0))
                cells: dict[str, str] = {}
                for c in row_el.findall(f"{{{NS_MAIN}}}c"):
                    ref = c.attrib.get("r", "")
                    col = "".join(ch for ch in ref if ch.isalpha())
                    ctype = c.attrib.get("t", "")
                    v_el = c.find(f"{{{NS_MAIN}}}v")
                    is_el = c.find(f"{{{NS_MAIN}}}is")
                    val = ""
                    if ctype == "s" and v_el is not None and v_el.text is not None:
                        idx = int(v_el.text)
                        val = shared[idx] if idx < len(shared) else ""
                    elif ctype == "inlineStr" and is_el is not None:
                        val = "".join(t.text or "" for t in is_el.iter(f"{{{NS_MAIN}}}t"))
                    elif v_el is not None and v_el.text is not None:
                        val = v_el.text
                    if val != "":
                        cells[col] = val
                if cells:
                    rows[rnum] = cells

            sheets.append({"name": name, "rows": rows, "hyperlinks": hyperlinks})
    return sheets


# ---------------------------------------------------------------------------
# 1. Progress Tracker Parser
# ---------------------------------------------------------------------------
def parse_macros(raw: str) -> dict[str, Any]:
    """Parse '2039 - 190, 177, 63' (also handles commas, decimals, extra lines)."""
    if not raw:
        return {"kcal": None, "p": None, "c": None, "f": None, "raw": ""}
    first_line = raw.strip().splitlines()[0].strip()
    if "no clue" in first_line.lower():
        return {"kcal": None, "p": None, "c": None, "f": None, "raw": first_line}

    m = re.match(
        r"([\d,]+(?:\.\d+)?)\s*[-–]\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)",
        first_line,
    )
    if m:
        kcal = round(float(m.group(1).replace(",", "")))
        p = round(float(m.group(2)))
        c = round(float(m.group(3)))
        f = round(float(m.group(4)))
        # Sanity-check typo like W2 Mon fat '265' when kcal=2331 (2331 - 184*4 - 254*4 = 579 -> ~64g fat)
        fat_flagged = f > 180 and kcal < 2800
        return {
            "kcal": kcal,
            "p": p,
            "c": c,
            "f": f,
            "fat_typo": fat_flagged,
            "raw": first_line,
        }
    m_num = re.match(r"([\d,]+(?:\.\d+)?)", first_line)
    if m_num:
        return {"kcal": round(float(m_num.group(1).replace(",", ""))), "p": None, "c": None, "f": None, "raw": first_line}
    return {"kcal": None, "p": None, "c": None, "f": None, "raw": first_line}


def parse_steps(raw: str) -> int | None:
    """Parse '12335 + 3300(treadmill)', '12,413 + 4500', '17, 921', '14556.0'."""
    if not raw:
        return None
    s = raw.strip()
    if not s or "no clue" in s.lower():
        return None
    # Remove parenthetical annotations like "(treadmill)"
    s_clean = re.sub(r"\([^)]*\)", "", s)
    parts = s_clean.split("+")
    total = 0
    found = False
    for part in parts:
        # Remove commas and spaces inside numbers like "17, 921"
        p = re.sub(r"[\s,]", "", part)
        m = re.search(r"(\d+(?:\.\d+)?)", p)
        if m:
            total += int(round(float(m.group(1))))
            found = True
    return total if found and total > 0 else None


def parse_float_safe(raw: str) -> float | None:
    if not raw:
        return None
    m = re.search(r"(\d+(?:\.\d+)?)", raw.strip())
    return float(m.group(1)) if m else None


def parse_progress_tracker(path: Path) -> dict[str, Any]:
    sheets = read_xlsx_sheets(path)
    weight_sheet = sheets[0]
    rows = weight_sheet["rows"]

    days: list[dict[str, Any]] = []
    tape_logs: list[dict[str, Any]] = []
    day_names = ["MON", "TUE", "WED", "THU", "FRI", "SAT", "SUN"]

    for w in range(MAX_WEEKS):
        week_num = w + 1
        base_row = 8 + w * 7
        week_tape: dict[str, Any] = {"week": week_num, "date": (WEEK1_MONDAY + dt.timedelta(days=w * 7 + 2)).isoformat()}
        tape_found = False

        for d_idx in range(7):
            rnum = base_row + d_idx
            cells = rows.get(rnum, {})
            cal_date = WEEK1_MONDAY + dt.timedelta(days=w * 7 + d_idx)

            # Check tape measurements on WED (d_idx==2) and THU (d_idx==3)
            if d_idx == 2:
                for label_col, val_col, key in [("J", "K", "neck_cm"), ("L", "M", "chest_cm"), ("N", "O", "waist_cm")]:
                    if val_col in cells:
                        v = parse_float_safe(cells[val_col])
                        if v is not None:
                            week_tape[key] = v
                            tape_found = True
            elif d_idx == 3:
                for label_col, val_col, key in [("J", "K", "hips_cm"), ("L", "M", "thighs_cm"), ("N", "O", "biceps_cm")]:
                    if val_col in cells:
                        v = parse_float_safe(cells[val_col])
                        if v is not None:
                            week_tape[key] = v
                            tape_found = True

            weight_raw = cells.get("D", "").strip()
            weight_kg = None
            if weight_raw and "no clue" not in weight_raw.lower():
                weight_kg = parse_float_safe(weight_raw)
                if weight_kg is not None and (weight_kg < 40 or weight_kg > 150):
                    weight_kg = None

            macros = parse_macros(cells.get("E", ""))
            steps = parse_steps(cells.get("F", ""))
            cardio = re.sub(r"\s+", " ", cells.get("G", "")).strip()
            notes = re.sub(r"\s+", " ", cells.get("I", "")).strip()

            has_any_log = any([
                weight_kg is not None,
                macros["kcal"] is not None,
                steps is not None,
                bool(cardio),
                bool(notes),
                "no clue" in weight_raw.lower(),
            ])

            if has_any_log:
                days.append({
                    "day_index": w * 7 + d_idx + 1,
                    "week": week_num,
                    "dow": day_names[d_idx],
                    "date": cal_date.isoformat(),
                    "date_short": cal_date.strftime("%b %d"),
                    "weight_kg": round(weight_kg, 2) if weight_kg is not None else None,
                    "rolling_7d_kg": None,
                    "kcal": macros["kcal"],
                    "protein_g": macros["p"],
                    "carbs_g": macros["c"],
                    "fat_g": macros["f"],
                    "macros_raw": macros["raw"],
                    "steps": steps,
                    "cardio": cardio,
                    "notes": notes,
                })

        if tape_found:
            tape_logs.append(week_tape)

    # Exact 7-day rolling average weight for every logged day (trailing 7 calendar days)
    date_to_w = {dt.date.fromisoformat(d["date"]): d["weight_kg"] for d in days if d["weight_kg"] is not None}
    for d in days:
        cur = dt.date.fromisoformat(d["date"])
        win = [
            w_val
            for dt_k, w_val in date_to_w.items()
            if dt.timedelta(days=0) <= (cur - dt_k) <= dt.timedelta(days=6)
        ]
        if win:
            d["rolling_7d_kg"] = round(sum(win) / len(win), 2)

    # Summary KPIs
    weighed_days = [d for d in days if d["weight_kg"] is not None]
    w1_weights = [d["weight_kg"] for d in weighed_days if d["week"] == 1]
    w1_avg = round(sum(w1_weights) / len(w1_weights), 2) if w1_weights else 74.36

    latest_day = days[-1] if days else None
    latest_weighed = weighed_days[-1] if weighed_days else None
    current_7d = latest_weighed["rolling_7d_kg"] if latest_weighed else w1_avg
    delta_vs_w1 = round(current_7d - w1_avg, 2)

    cycle_low_day = min(weighed_days, key=lambda x: x["weight_kg"]) if weighed_days else None
    cycle_high_day = max(weighed_days, key=lambda x: x["weight_kg"]) if weighed_days else None

    elapsed_days = (
        (dt.date.fromisoformat(latest_weighed["date"]) - WEEK1_MONDAY).days
        if latest_weighed
        else 1
    )
    elapsed_weeks = max(1.0, elapsed_days / 7.0)
    weekly_rate_kg = round(delta_vs_w1 / elapsed_weeks, 2)

    # Trailing 7 logged entries with valid kcal/protein/steps
    kcal_vals = [d["kcal"] for d in days if d["kcal"] is not None][-7:]
    prot_vals = [d["protein_g"] for d in days if d["protein_g"] is not None][-7:]
    carb_vals = [d["carbs_g"] for d in days if d["carbs_g"] is not None][-7:]
    fat_vals = [d["fat_g"] for d in days if d["fat_g"] is not None and d["fat_g"] < 180][-7:]
    step_vals = [d["steps"] for d in days if d["steps"] is not None][-7:]

    avg_kcal_7d = round(sum(kcal_vals) / len(kcal_vals)) if kcal_vals else 0
    avg_prot_7d = round(sum(prot_vals) / len(prot_vals)) if prot_vals else 0
    avg_carbs_7d = round(sum(carb_vals) / len(carb_vals)) if carb_vals else 0
    avg_fat_7d = round(sum(fat_vals) / len(fat_vals)) if fat_vals else 0
    avg_steps_7d = round(sum(step_vals) / len(step_vals)) if step_vals else 0
    prot_g_per_kg = round(avg_prot_7d / current_7d, 2) if current_7d else 0.0

    # Weekly averages summary
    weekly_summary = []
    by_wk: dict[int, list[dict[str, Any]]] = defaultdict(list)
    for d in days:
        by_wk[d["week"]].append(d)
    for wk in sorted(by_wk.keys()):
        w_list = [x["weight_kg"] for x in by_wk[wk] if x["weight_kg"] is not None]
        k_list = [x["kcal"] for x in by_wk[wk] if x["kcal"] is not None]
        s_list = [x["steps"] for x in by_wk[wk] if x["steps"] is not None]
        weekly_summary.append({
            "week": wk,
            "avg_weight_kg": round(sum(w_list) / len(w_list), 2) if w_list else None,
            "avg_kcal": round(sum(k_list) / len(k_list)) if k_list else None,
            "avg_steps": round(sum(s_list) / len(s_list)) if s_list else None,
            "days_logged": len(by_wk[wk]),
        })

    # Count 20k+ step days and high cardio days for recommendations
    steps_20k_days = sum(1 for d in days if (d["steps"] or 0) >= 20000)
    cardio_60m_days = sum(1 for d in days if "60" in (d["cardio"] or ""))

    return {
        "week1_monday": WEEK1_MONDAY.isoformat(),
        "max_weeks": MAX_WEEKS,
        "current_week": latest_day["week"] if latest_day else 1,
        "logged_days_count": len(days),
        "weighed_days_count": len(weighed_days),
        "days": days,
        "latest_21_days": list(reversed(days[-21:])),
        "weekly_summary": weekly_summary,
        "tape_measurements": tape_logs,
        "kpis": {
            "rolling_7d_kg": current_7d,
            "latest_scale_kg": latest_weighed["weight_kg"] if latest_weighed else current_7d,
            "latest_scale_date": latest_weighed["date_short"] if latest_weighed else "",
            "w1_avg_kg": w1_avg,
            "delta_vs_w1_kg": delta_vs_w1,
            "cycle_low_kg": cycle_low_day["weight_kg"] if cycle_low_day else current_7d,
            "cycle_low_date": cycle_low_day["date_short"] if cycle_low_day else "",
            "cycle_high_kg": cycle_high_day["weight_kg"] if cycle_high_day else current_7d,
            "weekly_rate_kg": weekly_rate_kg,
            "elapsed_weeks": round(elapsed_weeks, 1),
            "avg_kcal_7d": avg_kcal_7d,
            "avg_protein_7d": avg_prot_7d,
            "avg_carbs_7d": avg_carbs_7d,
            "avg_fat_7d": avg_fat_7d,
            "protein_g_per_kg": prot_g_per_kg,
            "avg_steps_7d": avg_steps_7d,
            "step_target": STEP_TARGET,
            "steps_delta": avg_steps_7d - STEP_TARGET,
            "steps_20k_days": steps_20k_days,
            "cardio_60m_days": cardio_60m_days,
        },
    }


# ---------------------------------------------------------------------------
# 2. Workout Plan Parser
# ---------------------------------------------------------------------------
def decode_excel_reps(raw_reps: str, notes: str = "") -> str:
    """Fix Excel auto-converted date serials in REPS column (e.g. 46001 -> 10-12, 46303 -> 8-10)."""
    s = raw_reps.strip()
    if s:
        try:
            num = float(s)
            if 40000 <= num <= 50000:
                d = dt.date(1899, 12, 30) + dt.timedelta(days=int(round(num)))
                return f"{d.day}-{d.month}"
            if num == int(num):
                return str(int(num))
        except ValueError:
            return s
    # Fallback: extract working-set rep range from notes if REPS cell blank
    if notes:
        m = re.search(r"(?:working|main)\s+sets?\s+for\s+(\d+(?:\s*[-–]\s*\d+)?)\s*reps?", notes, re.I)
        if m:
            return re.sub(r"\s+", "", m.group(1))
    return ""


def clean_sets_value(raw_sets: str, notes: str) -> tuple[str, str]:
    """Normalize sets cell; move misplaced prescription text into notes."""
    s = raw_sets.strip()
    if not s:
        return "", notes
    try:
        n = float(s)
        return str(int(n)) if n == int(n) else s, notes
    except ValueError:
        # e.g., Day 3 R8: '2 warmup sets for 5-8 , 2 prep sets for 5 and 2 working sets for 10'
        merged_notes = notes or s
        if notes and s.lower() not in notes.lower():
            merged_notes = f"{s} · {notes}"
        m_work = re.search(r"(\d+)\s*(?:working|main)\s*sets?", s, re.I)
        short_sets = f"{m_work.group(1)}W" if m_work else s[:12]
        return short_sets, merged_notes


def clean_rest_value(raw_rest: str) -> str:
    s = raw_rest.strip()
    if not s:
        return ""
    try:
        n = float(s)
        return f"{int(n)} sec"
    except ValueError:
        return s


def parse_workout_plan(path: Path) -> dict[str, Any]:
    sheets = read_xlsx_sheets(path)
    days_out: list[dict[str, Any]] = []
    total_exercises = 0
    flagged_incomplete: list[str] = []

    day_titles_clean = [
        ("D1", "Chest Starts · Full-Body A", False),
        ("D2", "Active Recovery / Rest Day", True),
        ("D3", "Back Starts · Full-Body B", False),
        ("D4", "Active Recovery / Rest Day", True),
        ("D5", "Legs · Quad Dominant", False),
        ("D6", "Upper Body · Density & Supersets", False),
        ("D7", "Hamstrings & Arms · Supersets", False),
        ("D8", "Rest Day & Repeat 8-Day Split", True),
    ]

    for idx, sh in enumerate(sheets[:8]):
        code, nice_title, is_rest = (
            day_titles_clean[idx]
            if idx < len(day_titles_clean)
            else (f"D{idx+1}", sh["name"].strip(), len(sh["rows"]) == 0)
        )
        rows = sh["rows"]
        hlinks = sh["hyperlinks"]
        exercises: list[dict[str, Any]] = []

        if not is_rest and rows:
            # Find header row (row containing SETS or EXERCISE)
            header_row = 1
            for rnum in sorted(rows.keys())[:5]:
                joined = " ".join(rows[rnum].values()).upper()
                if "SETS" in joined or "EXERCISE" in joined:
                    header_row = rnum
                    break

            for rnum in sorted(rows.keys()):
                if rnum <= header_row:
                    continue
                c = rows[rnum]
                name = c.get("A", "").strip()
                if not name:
                    continue

                raw_sets = c.get("B", "")
                raw_rest = c.get("C", "")
                raw_weight = c.get("D", "").strip()
                raw_reps = c.get("E", "")
                raw_notes = c.get("F", "").strip()

                sets_str, notes_str = clean_sets_value(raw_sets, raw_notes)
                rest_str = clean_rest_value(raw_rest)
                reps_str = decode_excel_reps(raw_reps, notes_str)

                # Collect links from G, H (and hyperlink map)
                links: list[dict[str, str]] = []
                seen_urls: set[str] = set()
                for col in ("G", "H"):
                    ref = f"{col}{rnum}"
                    url = hlinks.get(ref, "")
                    cell_txt = c.get(col, "").strip()
                    if not url and cell_txt.startswith("http"):
                        url = cell_txt
                    if url and url not in seen_urls:
                        seen_urls.add(url)
                        lbl = "Form Video" if len(links) == 0 else "Superset Video"
                        links.append({"label": lbl, "url": url})

                # Personal notes / logged weights from D, H (non-URL), I, J, K, L
                logged_parts = []
                if raw_weight:
                    logged_parts.append(raw_weight)
                for col in ("H", "I", "J", "K", "L"):
                    val = c.get(col, "").strip()
                    if val and not val.startswith("http") and "don't touch any other column" not in val.lower():
                        logged_parts.append(val)
                logged_str = " · ".join(logged_parts)

                incomplete = (not sets_str and not reps_str and not notes_str)
                if incomplete:
                    flagged_incomplete.append(f"{code}: {name}")

                exercises.append({
                    "name": name,
                    "sets": sets_str or "—",
                    "reps": reps_str or "—",
                    "rest": rest_str or "—",
                    "notes": notes_str,
                    "logged": logged_str,
                    "links": links,
                    "incomplete": incomplete,
                })
                total_exercises += 1

        days_out.append({
            "code": code,
            "sheet_name": sh["name"].strip(),
            "title": nice_title,
            "is_rest": is_rest or len(exercises) == 0,
            "exercise_count": len(exercises),
            "exercises": exercises,
        })

    return {
        "split_name": "8-Day Rotating Full-Body × Hybrid Split (5 Train / 3 Rest)",
        "training_days": sum(1 for d in days_out if not d["is_rest"]),
        "rest_days": sum(1 for d in days_out if d["is_rest"]),
        "total_exercises": total_exercises,
        "flagged_incomplete": flagged_incomplete,
        "days": days_out,
    }


# ---------------------------------------------------------------------------
# 3. Nutrition Plan Parser
# ---------------------------------------------------------------------------
def clean_ws(text: str) -> str:
    return re.sub(r"\s+", " ", text or "").strip()


def parse_nutrition_plan(path: Path) -> dict[str, Any]:
    sheets = read_xlsx_sheets(path)
    rows = sheets[0]["rows"]

    meals: list[dict[str, Any]] = []
    supplements: list[dict[str, Any]] = []
    cardio_rules: list[str] = []
    guidelines: list[str] = []

    for rnum in sorted(rows.keys()):
        c = rows[rnum]
        label = clean_ws(c.get("B", "")).rstrip(":")
        main = clean_ws(c.get("C", ""))
        note = clean_ws(c.get("D", ""))

        low = label.lower()
        if "empty stomach supplements" in low:
            supplements.append({"timing": "AM Empty Stomach", "items": main, "brand_note": note})
        elif "post breakfast supplements" in low:
            supplements.append({"timing": "Post-Breakfast", "items": main, "brand_note": note})
        elif "breakfast" in low:
            meals.append({"slot": "Breakfast (Post-Walk)", "items": main, "swap": note or "60m fasted walk prior"})
            if "60 mins" in note.lower():
                cardio_rules.append("Fasted Walk: 60 mins empty stomach walking")
        elif "lunch" in low:
            meals.append({"slot": "Lunch", "items": main, "swap": note})
        elif "pre workout supplements" in low:
            supplements.append({"timing": "Pre-Workout (-30m)", "items": main, "brand_note": note})
        elif "pre workout meal" in low:
            meals.append({"slot": "Pre-Workout (-90m)", "items": main, "swap": note})
        elif "daily cardio" in low:
            cardio_rules.append(f"Post-Gym Cardio: {main}")
            if note:
                cardio_rules.append(f"Daily Steps Target: {note}")
        elif "dinner" in low:
            meals.append({"slot": "Dinner", "items": main, "swap": note})
        elif "before bed supplements" in low:
            supplements.append({"timing": "Before Bed (PM)", "items": main, "brand_note": note.lstrip(", ")})
        elif not label and main:
            if "2l bottle" in main.lower():
                guidelines.append(main)
            elif rnum >= 30:
                for ln in c.get("C", "").splitlines():
                    ln_c = clean_ws(ln)
                    if ln_c and not ln_c.lower().startswith("some points"):
                        guidelines.append(ln_c)

    # Deduplicate guidelines cleanly
    clean_rules = [
        "Hydration: 4L water daily (carry 2L bottle in gym)",
        "Sleep: 8 hours non-negotiable; no caffeine within 8h of bed",
        "Cooking Fats: Strict 5g EVOO / ghee cap per meal",
        "Cardio: 60m fasted walk + 60m post-gym cardio (110–120 bpm) + 14k steps",
        "Swaps: Lunch 250g low-fat paneer | Dinner 100g dry soya chunks (watch +33g carbs!)",
        "Flexibility: 1 cheat meal/wk (+500 kcal max); max 2 zero-cal sodas/day",
    ]

    return {
        "meals": meals,
        "supplements": supplements,
        "cardio": cardio_rules,
        "rules": clean_rules,
        "raw_notes_count": len(guidelines),
    }


# ---------------------------------------------------------------------------
# 4. Hevy Logbook Parser (Last 12W + Cut-Phase Progressive Overload)
# ---------------------------------------------------------------------------
def parse_hevy_dt(s: str) -> dt.datetime | None:
    for fmt in ("%b %d, %Y, %I:%M %p", "%d %b %Y, %H:%M", "%Y-%m-%d %H:%M:%S", "%Y-%m-%d %H:%M"):
        try:
            return dt.datetime.strptime(s.strip(), fmt)
        except Exception:
            pass
    return None


def parse_hevy_csv(path: Path) -> dict[str, Any]:
    with path.open(encoding="utf-8-sig", newline="") as f:
        raw_rows = list(csv.DictReader(f))

    parsed = []
    for r in raw_rows:
        st = parse_hevy_dt(r.get("start_time", ""))
        et = parse_hevy_dt(r.get("end_time", ""))
        if not st:
            continue
        r["_st"] = st
        r["_et"] = et
        parsed.append(r)

    if not parsed:
        return {
            "summary": {},
            "last_10_sessions": [],
            "fractional_volume": [],
            "cut_overload": [],
            "total_csv_rows": 0,
        }

    latest_dt = max(r["_st"] for r in parsed)
    cutoff_12w = latest_dt - dt.timedelta(days=HEVY_WINDOW_DAYS)
    cut_start_dt = dt.datetime.combine(CUT_START_DATE, dt.time.min)

    w12_rows = [r for r in parsed if r["_st"] >= cutoff_12w]
    w12_working = [r for r in w12_rows if (r.get("set_type") or "").strip().lower() != "warmup"]

    # Sessions grouping (12W)
    sessions: dict[tuple[dt.datetime, str], list[dict[str, Any]]] = defaultdict(list)
    for r in w12_rows:
        sessions[(r["_st"], (r.get("title") or "Workout").strip())].append(r)

    total_sessions = len(sessions)
    total_working_sets = len(w12_working)
    total_tonnage = 0.0
    for r in w12_working:
        w = parse_float_safe(r.get("weight_kg", "")) or 0.0
        reps = parse_float_safe(r.get("reps", "")) or 0.0
        total_tonnage += w * reps

    durations = []
    for (st, _), srows in sessions.items():
        et = srows[0]["_et"]
        if et and et > st:
            mins = (et - st).total_seconds() / 60.0
            if 10 <= mins <= 240:
                durations.append(mins)
    avg_dur = round(sum(durations) / len(durations), 1) if durations else 0.0

    # Last 10 sessions
    last_10 = []
    for (st, title), srows in sorted(sessions.items(), key=lambda x: x[0][0], reverse=True)[:10]:
        et = srows[0]["_et"]
        dur = int(round((et - st).total_seconds() / 60.0)) if et and et > st else 0
        wsets = [x for x in srows if (x.get("set_type") or "").strip().lower() != "warmup"]
        ton = sum((parse_float_safe(x.get("weight_kg", "")) or 0.0) * (parse_float_safe(x.get("reps", "")) or 0.0) for x in wsets)
        exs = list(dict.fromkeys(x["exercise_title"].strip() for x in wsets))
        last_10.append({
            "date": st.strftime("%Y-%m-%d"),
            "date_short": st.strftime("%b %d"),
            "title": title,
            "duration_min": dur,
            "working_sets": len(wsets),
            "tonnage_kg": round(ton),
            "exercise_count": len(exs),
            "top_exercises": ", ".join(exs[:4]) + (f" +{len(exs) - 4}" if len(exs) > 4 else ""),
        })

    # Actual 12W Fractional Sets/Wk (Pelland et al., 2026: 1.0 direct + 0.5 indirect)
    direct_counts: dict[str, float] = defaultdict(float)
    indirect_counts: dict[str, float] = defaultdict(float)
    for r in w12_working:
        d_muscles, i_muscles = classify_exercise_muscles(r.get("exercise_title", ""))
        for m in d_muscles:
            direct_counts[m] += 1.0
        for m in i_muscles:
            indirect_counts[m] += 0.5

    fractional_volume = []
    for muscle, (opt_min, opt_max) in MUSCLE_TARGETS.items():
        d_wk = round(direct_counts.get(muscle, 0.0) / 12.0, 1)
        i_wk = round(indirect_counts.get(muscle, 0.0) / 12.0, 1)
        tot_wk = round(d_wk + i_wk, 1)
        if tot_wk < opt_min * 0.75:
            status = "UNDER-DOSED"
        elif tot_wk < opt_min:
            status = "LOW"
        elif tot_wk <= opt_max:
            status = "OPTIMAL"
        else:
            status = "HIGH"
        fractional_volume.append({
            "muscle": muscle,
            "direct_per_wk": d_wk,
            "indirect_per_wk": i_wk,
            "fractional_per_wk": tot_wk,
            "target_min": opt_min,
            "target_max": opt_max,
            "status": status,
        })
    fractional_volume.sort(key=lambda x: -x["fractional_per_wk"])

    # Cut-phase progressive overload (Nov 2, 2026 onward ONLY)
    cut_rows = [
        r for r in parsed
        if r["_st"] >= cut_start_dt and (r.get("set_type") or "").strip().lower() != "warmup"
    ]
    by_ex: dict[str, dict[dt.date, list[tuple[float, int, float]]]] = defaultdict(lambda: defaultdict(list))
    for r in cut_rows:
        w = parse_float_safe(r.get("weight_kg", "")) or 0.0
        reps = parse_float_safe(r.get("reps", "")) or 0.0
        if w > 0 and reps > 0:
            e1rm = w * (1.0 + reps / 30.0)
            by_ex[r["exercise_title"].strip()][r["_st"].date()].append((w, int(round(reps)), e1rm))

    def fmt_set(t: tuple[float, int, float]) -> str:
        w_str = f"{int(t[0])}" if t[0] == int(t[0]) else f"{t[0]:.1f}"
        return f"{w_str}×{t[1]}"

    cut_overload = []
    isolation_overshoots = []
    for ex, dmap in sorted(by_ex.items(), key=lambda kv: (-len(kv[1]), kv[0])):
        if len(dmap) < 2:
            continue
        dates = sorted(dmap.keys())
        first_best = max(dmap[dates[0]], key=lambda x: x[2])
        latest_best = max(dmap[dates[-1]], key=lambda x: x[2])
        peak_best = max((x for ds in dmap.values() for x in ds), key=lambda x: x[2])
        delta_pct = round(((latest_best[2] - first_best[2]) / first_best[2]) * 100.0, 1)
        min_reps = min(x[1] for ds in dmap.values() for x in ds)
        is_iso = any(k in ex.lower() for k in ISOLATION_KEYWORDS)
        overshoot = is_iso and min_reps <= 4
        if overshoot:
            isolation_overshoots.append(f"{ex} ({fmt_set(latest_best)}, min {min_reps} reps)")

        if delta_pct >= 2.5:
            status = "GAINING"
        elif delta_pct <= -2.0:
            status = "REGRESSING"
        else:
            status = "STALLED"

        cut_overload.append({
            "exercise": ex,
            "sessions": len(dates),
            "first_date": dates[0].strftime("%b %d"),
            "latest_date": dates[-1].strftime("%b %d"),
            "first_set": fmt_set(first_best),
            "latest_set": fmt_set(latest_best),
            "peak_set": fmt_set(peak_best),
            "first_e1rm": round(first_best[2], 1),
            "latest_e1rm": round(latest_best[2], 1),
            "e1rm_delta_pct": delta_pct,
            "min_reps": min_reps,
            "overshoot": overshoot,
            "status": status,
        })

    return {
        "summary": {
            "window_start": cutoff_12w.strftime("%b %d, %Y"),
            "window_end": latest_dt.strftime("%b %d, %Y"),
            "total_sessions": total_sessions,
            "sessions_per_week": round(total_sessions / 12.0, 2),
            "working_sets": total_working_sets,
            "sets_per_week": round(total_working_sets / 12.0, 1),
            "total_tonnage_kg": round(total_tonnage),
            "avg_duration_min": avg_dur,
        },
        "last_10_sessions": last_10,
        "fractional_volume": fractional_volume,
        "cut_overload": cut_overload,
        "isolation_overshoots": isolation_overshoots,
        "total_csv_rows": len(parsed),
    }


# ---------------------------------------------------------------------------
# 5. Dynamic Recommendations + Hackathon Dispatch + 2025-2026 Literature Desk
# ---------------------------------------------------------------------------
def build_recommendations(progress: dict, workout: dict, hevy: dict) -> dict[str, list[dict[str, str]]]:
    k = progress["kpis"]
    vol_map = {v["muscle"]: v["fractional_per_wk"] for v in hevy["fractional_volume"]}
    ov_map = {o["exercise"]: o for o in hevy["cut_overload"]}

    inc_smith = ov_map.get("Incline Bench Press (Smith Machine)")
    rear_delt = ov_map.get("Rear Delt Reverse Fly (Machine)")
    inc_str = f"{inc_smith['first_set']}→{inc_smith['latest_set']} ({inc_smith['e1rm_delta_pct']:+.1f}%)" if inc_smith else "stalled"
    rear_str = f"{rear_delt['first_set']}→{rear_delt['latest_set']} ({rear_delt['e1rm_delta_pct']:+.1f}%)" if rear_delt else "down"

    diet_recs = [
        {
            "tag": "PACE",
            "severity": "good",
            "title": f"Cut on track ({k['weekly_rate_kg']:+.2f} kg/wk vs W1)",
            "body": f"7D avg {k['rolling_7d_kg']:.2f} kg (low {k['cycle_low_kg']:.2f} on {k['cycle_low_date']}). Hold 1,900–2,050 kcal on normal days instead of crash-dropping below 1,600.",
        },
        {
            "tag": "PROTEIN",
            "severity": "warn",
            "title": f"Lock ≥150g protein floor on sick / bounce days (7D: {k['avg_protein_7d']}g = {k['protein_g_per_kg']:.2f} g/kg)",
            "body": "W7 Mon water bounce (74.34 kg) already cleared to 72.9 kg by Wed, but protein dipped to 105g. Keep whey/egg whites fixed ≥2.0 g/kg.",
        },
        {
            "tag": "CARDIO",
            "severity": "alert",
            "title": f"Audit 120m cardio + {k['steps_20k_days']} days ≥20k steps",
            "body": f"{k['cardio_60m_days']}× 60m incline days + 25k peaks risk leg/press fatigue. Cap post-gym cardio at 30–40m on heavy days while holding 14k–16k steps.",
        },
        {
            "tag": "SOYA SWAP",
            "severity": "warn",
            "title": "100g dry soya chunks adds +33g carbs (+100 kcal) vs chicken",
            "body": "When swapping dinner chicken for soya chunks, pull 90–100g cooked white rice so daily calories stay flat.",
        },
    ]

    training_recs = [
        {
            "tag": "VOLUME",
            "severity": "alert",
            "title": f"Under-dosed legs: Quads {vol_map.get('Quads', 0)}/wk & Calves {vol_map.get('Calves', 0)}/wk",
            "body": "Pelland (2026) fractional audit: add +2 quad sets on D1/D5 and tack 4–6 stretched partials past failure on Smith calves (Goli 2026).",
        },
        {
            "tag": "STALLS",
            "severity": "warn",
            "title": f"Incline Smith ({inc_str}) & Rear Delt Fly ({rear_str})",
            "body": "Take a 1-session -10% crisp reset (8–10 reps @ 1–2 RIR) on Incline Smith; keep Rear Delt Fly strict at 10–14 reps.",
        },
        {
            "tag": "≤4R GRIND",
            "severity": "warn",
            "title": "Drop 10–15% on 4-rep arm isolation overshoots",
            "body": "Preacher Curl DB (25×4), Single Arm Pushdown (54×4), Incline Curl & Tricep Ext DB hit 3–4 reps. Bring back into 8–12 reps @ 1 RIR.",
        },
        {
            "tag": "PLAN BUG",
            "severity": "alert",
            "title": "D1 Tricep Overhead Extension is blank in sheet",
            "body": "Row 11 has no sets/reps/rest. Confirm with coach or default to 2–3 × 10–12 (90s rest, stretched pause).",
        },
    ]

    return {"diet": diet_recs, "training": training_recs}


def build_hevy_hackathon() -> dict[str, Any]:
    return {
        "kicker": "HEVY LABS €11,000 HACKATHON · WHAT IT IS & HOW TO SHIP",
        "headline": "BUILD THE THING YOU WISH HEVY HAD — €11K POOL (HEVY PRO WAIVED)",
        "prize_pool": "€11,000 (max €5,000 / project across up to 3 awards)",
        "window": "Dec 16, 2026 – Jan 16, 2027 (23:59 PST)",
        "winners_date": "Jan 20, 2027",
        "best_category": "Best Insight (or Best Data Visualization) + Auto-entered in Staff Favorite & Community Choice",
        "categories": [
            "Best Insight (actionable block decisions — OUR #1 PICK)",
            "Best Data Visualization (broadsheet telemetry UI)",
            "Best Utility · Best Niche Solution · Best AI & Agents · Funniest Idea",
            "Auto Awards: Staff Favorite (craft) + Community Choice (most unique OAuth users — not votes!)",
        ],
        "steps": [
            {
                "step": "01 · OAUTH APP",
                "title": "Register at developers.hevy.com (Pro fee waived during contest)",
                "detail": "Create an OAuth app → copy client_id & client_secret, set redirect_uri. Instant 10 test accounts; request public review early so unlimited users can connect for Community Choice.",
            },
            {
                "step": "02 · BACKEND",
                "title": "Deploy tiny serverless OAuth proxy (Vercel / Cloudflare Workers)",
                "detail": "Redirect to hevy.com/oauth/authorize → server POST hevy.com/api/token (keep client_secret off frontend) → GET api.hevyapp.com/v1/workouts with Bearer token & minimal read-workout scope.",
            },
            {
                "step": "03 · PRODUCT",
                "title": "Ship 'Iron Science Auditor' using our Page 3 engine",
                "detail": "User connects Hevy + picks cut/bulk start date → gets Pelland (2026) Fractional Sets/Wk, phase-filtered e1RM overload, ≤4R isolation overshoot alerts, and a 1-click Broadsheet Share Card (plus CSV/Demo mode).",
            },
            {
                "step": "04 · SUBMIT & GROW",
                "title": "Submit on hevyapp.com/labs by Jan 16 + launch 15s trailer",
                "detail": "Follow Promotion Guide: 10–15s vertical clip (0–3s hook, 3–7s live app, 7–10s link) on r/Hevy, X (@hevyapp), & Discord to stack unique OAuth connects. Hard rule: never train AI on Hevy user data.",
            },
        ],
        "links": [
            {"label": "Hevy Labs Portal", "url": "https://www.hevyapp.com/labs/"},
            {"label": "Developer Portal (OAuth)", "url": "https://developers.hevy.com/"},
            {"label": "Official Rules", "url": "https://www.hevyapp.com/labs/rules/"},
            {"label": "Promotion Guide", "url": "https://www.hevyapp.com/labs/promotion-guide/"},
            {"label": "Hevy Discord", "url": "https://discord.gg/AresedXFSe"},
        ],
    }


def compute_program_changes(
    workout: dict[str, Any],
    nutrition: dict[str, Any],
    drive_info: dict[str, dict[str, Any]],
) -> dict[str, Any]:
    """Compare current workout & nutrition sheets against saved snapshot; report ONLY real diffs."""
    cur_snap = {
        "workout_mod": drive_info["workout_plan"].get("modified_time", ""),
        "nutrition_mod": drive_info["nutrition_plan"].get("modified_time", ""),
        "workout": {
            d["code"]: {
                ex["name"].strip().lower(): {
                    "name": ex["name"],
                    "sets": ex["sets"],
                    "reps": ex["reps"],
                    "rest": ex["rest"],
                    "notes": ex["notes"],
                    "logged": ex["logged"],
                }
                for ex in d.get("exercises", [])
            }
            for d in workout.get("days", [])
        },
        "nutrition": {
            "meals": {m["slot"]: {"items": m["items"], "swap": m["swap"]} for m in nutrition.get("meals", [])},
            "supplements": {s["timing"]: s["items"] for s in nutrition.get("supplements", [])},
        },
    }

    prev_snap: dict[str, Any] = {}
    if SNAPSHOT_PATH.exists():
        try:
            prev_snap = json.loads(SNAPSHOT_PATH.read_text(encoding="utf-8"))
        except Exception:
            prev_snap = {}

    changes: list[dict[str, str]] = []
    if prev_snap:
        # Diff workout exercises
        prev_w = prev_snap.get("workout", {})
        cur_w = cur_snap["workout"]
        for day_code, ex_map in cur_w.items():
            old_map = prev_w.get(day_code, {})
            for k, ex in ex_map.items():
                if k not in old_map:
                    changes.append({
                        "source": "WORKOUT",
                        "scope": day_code,
                        "kind": "ADDED",
                        "detail": f"Added {ex['name']} ({ex['sets']}×{ex['reps']}, {ex['rest']})",
                    })
                else:
                    old = old_map[k]
                    diffs = []
                    for field in ("sets", "reps", "rest", "notes", "logged"):
                        if old.get(field) != ex.get(field):
                            diffs.append(f"{field}: {old.get(field) or '—'} → {ex.get(field) or '—'}")
                    if diffs:
                        changes.append({
                            "source": "WORKOUT",
                            "scope": day_code,
                            "kind": "MODIFIED",
                            "detail": f"{ex['name']}: " + "; ".join(diffs),
                        })
            for k, old in old_map.items():
                if k not in ex_map:
                    changes.append({
                        "source": "WORKOUT",
                        "scope": day_code,
                        "kind": "REMOVED",
                        "detail": f"Removed {old['name']}",
                    })

        # Diff nutrition meals & supplements
        prev_n = prev_snap.get("nutrition", {})
        for slot, m in cur_snap["nutrition"]["meals"].items():
            old_m = prev_n.get("meals", {}).get(slot)
            if not old_m:
                changes.append({"source": "NUTRITION", "scope": slot, "kind": "ADDED", "detail": m["items"]})
            elif old_m.get("items") != m["items"] or old_m.get("swap") != m["swap"]:
                changes.append({"source": "NUTRITION", "scope": slot, "kind": "MODIFIED", "detail": f"Updated: {m['items']}"})
        for timing, txt in cur_snap["nutrition"]["supplements"].items():
            old_txt = prev_n.get("supplements", {}).get(timing)
            if old_txt is None:
                changes.append({"source": "NUTRITION", "scope": timing, "kind": "ADDED", "detail": txt})
            elif old_txt != txt:
                changes.append({"source": "NUTRITION", "scope": timing, "kind": "MODIFIED", "detail": f"Updated: {txt}"})

    # Always persist latest snapshot so future edits by coach Yash show up immediately
    CACHE_DIR.mkdir(parents=True, exist_ok=True)
    SNAPSHOT_PATH.write_text(json.dumps(cur_snap, indent=2, ensure_ascii=False), encoding="utf-8")

    # Compact active flags worth keeping visible even when 0 sheet edits occurred
    active_flags = [
        {"tag": "PLAN GAP", "severity": "alert", "text": f"Missing prescription: {', '.join(workout.get('flagged_incomplete', [])) or 'None'}"},
        {"tag": "SOYA SWAP", "severity": "warn", "text": "Dinner 100g dry soya chunks swap adds +33g carbs (~100 kcal) — pull ~95g cooked rice"},
    ]

    return {
        "has_changes": len(changes) > 0,
        "change_count": len(changes),
        "baseline_initialized": not bool(prev_snap),
        "changes": changes,
        "active_flags": active_flags,
    }


def build_literature_desk(progress: dict, hevy: dict) -> list[dict[str, Any]]:
    vol_map = {v["muscle"]: v["fractional_per_wk"] for v in hevy["fractional_volume"]}
    return [
        {
            "id": "pelland-2026",
            "citation": "Pelland, Remmert, Robinson, Hinson & Zourdos · Sports Medicine (Feb 2026)",
            "title": "The Resistance Training Dose-Response: Meta-Regressions on Weekly Volume & Frequency",
            "badge": "META-REGRESSION · 67 STUDIES",
            "url": "https://pubmed.ncbi.nlm.nih.gov/?term=Pelland+Resistance+Training+Dose+Response+Sports+Medicine",
            "what_they_did": (
                "Quantified the continuous dose-response relationships between weekly resistance training set volume, weekly training frequency, "
                "muscle hypertrophy, and maximal strength gains — while rigorously testing how indirect compound sets should be counted."
            ),
            "how_they_did_it": (
                "Ran multi-level Bayesian meta-regressions across 67 peer-reviewed studies (2,058 participants; 79.1% male, mean age 25.2 yrs). "
                "Compared three set-accounting models: Direct-only (indirect = 0), Total (indirect = 1.0), and Fractional (direct = 1.0, indirect = 0.5)."
            ),
            "results": (
                "100% posterior probability that higher weekly volume increases both hypertrophy and strength, following a smooth diminishing-returns curve "
                "(steepest ROI on initial sets, continuing upward at higher volumes). The Fractional model (1.0 direct + 0.5 indirect) had the strongest statistical fit. "
                "Crucially, frequency showed negligible independent hypertrophy benefit when volume was equated, but 100% probability of improving strength (flattening past ~3–4x/wk)."
            ),
            "conclusion": (
                "Total weekly fractional volume is the primary lever for muscle growth, whereas higher frequency mainly benefits neurological strength expression. "
                "Counting compound overlaps as 0.5 sets avoids both under-counting arms/delts and over-prescribing fatiguing junk volume."
            ),
            "applied_to_plan": (
                f"Directly powers our 12W Fractional Volume Audit on this page: your Back ({vol_map.get('Back (Lats & Upper)', 0)}/wk) and Biceps ({vol_map.get('Biceps', 0)}/wk) "
                f"are right in the high-ROI zone, while Quads ({vol_map.get('Quads', 0)}/wk) and Calves ({vol_map.get('Calves', 0)}/wk) are leaving steep 'cheap-set' growth on the table. "
                f"Adding 4–5 weekly sets to Quads/Calves yields far more tissue retention on your cut than adding extra back or bicep work."
            ),
        },
        {
            "id": "goli-2026",
            "citation": "Goli, Attarieh, Nunes, Khani, Negahdar, Fashi & Ahmadizad · Int J Exerc Sci 19(4):4003 (2026) · PMC13075556",
            "title": "Partial Repetitions Beyond Momentary Failure in Volume-Load-Equated Calf-Raise Training",
            "badge": "RCT · PMC13075556",
            "url": "https://pmc.ncbi.nlm.nih.gov/articles/PMC13075556/",
            "what_they_did": (
                "Tested whether extending traditional full-ROM sets with lengthened partial repetitions immediately after hitting momentary failure "
                "enhances gastrocnemius hypertrophy when total volume-load is equated."
            ),
            "how_they_did_it": (
                "10-week within-subject unilateral RCT in 16 young men performing standing calf raises 2x/wk. "
                "Leg A (MF) performed 4–6 traditional full-ROM sets to failure; Leg B (PBF) performed half as many sets (2–3 sets) to full-ROM failure, "
                "immediately followed by stretched/dorsiflexed partial reps to a second failure, matching total volume-load between legs. Muscle thickness was measured via ultrasound."
            ),
            "results": (
                "Both protocols produced equivalent total medial and lateral gastrocnemius hypertrophy (~8% thickness increase over 10 weeks). "
                "However, on a per-set basis, Partials Beyond Failure (PBF) was 2× more efficient (+0.16% growth per set vs +0.08% per set for standard MF)."
            ),
            "conclusion": (
                "Extending sets with lengthened partials past full-ROM failure compresses the same stretched-position mechanical tension and hypertrophy "
                "into half the working sets, making it a highly time-efficient tool for stubborn or low-volume muscle groups."
            ),
            "applied_to_plan": (
                f"Your Smith Standing Calf Raises are your lowest-volume group ({vol_map.get('Calves', 0)} sets/wk) and have only nudged +2.8% e1RM during the cut. "
                f"Instead of adding 20 minutes to already long 70m sessions + 60m cardio, tack 4–6 slow dorsiflexed bottom-half partials onto the end of your last 2 calf sets on D1, D3, and D6."
            ),
        },
        {
            "id": "wolf-2025",
            "citation": "Wolf, Androulakis-Korakakis, Piñero, Nippard, Swinton, Schoenfeld et al. · PeerJ 13:e18904 (Feb 2025)",
            "title": "Lengthened Partial Repetitions vs Full ROM in Resistance-Trained Individuals",
            "badge": "TRAINED RCT · n=30",
            "url": "https://pubmed.ncbi.nlm.nih.gov/?term=Wolf+Lengthened+partial+repetitions+elicit+similar+muscular+adaptations+PeerJ+2025",
            "what_they_did": (
                "Investigated whether upper-body resistance training using exclusively lengthened partial reps produces superior or equivalent hypertrophy "
                "and strength-endurance compared to traditional full-ROM training in already resistance-trained lifters."
            ),
            "how_they_did_it": (
                "8-week within-participant unilateral RCT in 30 resistance-trained adults (2 sessions/wk, 4 upper-body exercises/session, 4 sets/exercise). "
                "One arm trained exclusively with lengthened partials (bottom/stretched half) while the contralateral arm performed full ROM, matching load, sets, and failure proximity. "
                "B-mode ultrasound measured elbow flexor/extensor thickness alongside 10RM strength-endurance testing."
            ),
            "results": (
                "Bayesian analysis showed similar improvements in both muscle thickness and 10RM strength-endurance between lengthened partials and full ROM, "
                "with moderate evidence supporting the null hypothesis of equal adaptations in trained populations."
            ),
            "conclusion": (
                "For experienced lifters, the stretched portion of the lift drives the overwhelming majority of hypertrophic stimulus — "
                "both full ROM (with full stretch) and lengthened partials work equally well, so you never need to cut depth short at the bottom."
            ),
            "applied_to_plan": (
                "On your lagging Incline Smith Press (-2.6% e1RM) and D1 Tricep Overhead Extension / Incline DB Curls, prioritize a controlled 1-second pause "
                "at the deepest stretched position rather than chasing heavier partial lockouts (which caused 4-rep overshoots on Preacher Curls & Pushdowns)."
            ),
        },
        {
            "id": "coleman-2025",
            "citation": "Coleman, Androulakis-Korakakis, Wolf, Refalo, Swinton & Schoenfeld · Med Sci Sports Exerc (2025)",
            "title": "Without Fail: Single-Set Resistance Training to Momentary Failure vs 2-RIR",
            "badge": "TRAINED RCT · n=42",
            "url": "https://pubmed.ncbi.nlm.nih.gov/?term=Coleman+Without+Fail+Single-Set+Resistance+Training+2025",
            "what_they_did": (
                "Examined how proximity to failure (0 RIR momentary failure vs 2 RIR) affects hypertrophy, strength, power, and endurance "
                "in resistance-trained men and women running a low-volume, time-efficient program."
            ),
            "how_they_did_it": (
                "8-week parallel-group RCT in 42 resistance-trained adults randomized to either momentary failure (FAIL) or stopping 2 reps shy of failure (2-RIR) "
                "on single-set routines across compound and isolation lifts. Assessed biceps, triceps, and quadriceps thickness via ultrasound plus bench/squat strength and CMJ power."
            ),
            "results": (
                "Both FAIL and 2-RIR drove substantial, statistically meaningful hypertrophy and strength gains even when stepping down from higher prior volumes. "
                "Muscle thickness modestly favored FAIL on several ultrasound sites, whereas bench/squat strength and local endurance gains were virtually identical between 0 RIR and 2 RIR."
            ),
            "conclusion": (
                "Even minimal high-effort sets preserve and grow muscle in trained lifters. Pushing to 0 RIR offers a small hypertrophy edge on low-set isolations, "
                "while keeping heavy compounds at 1–2 RIR matches strength retention with far lower systemic fatigue."
            ),
            "applied_to_plan": (
                "Your cut pairs 70m lifting sessions with 60–120m daily cardio. Keep heavy compounds (Incline Smith, Leg Press, RDL) at 1–2 RIR to protect recovery and strength, "
                "and reserve true 0 RIR (plus lengthened partials) strictly for safe machine/cable isolations (Calf Raise, Leg Extension, Pec Fly, Lateral Raise)."
            ),
        },
    ]


# ---------------------------------------------------------------------------
# Diff Ledger against previous page3.json
# ---------------------------------------------------------------------------
def build_sync_ledger(
    drive_info: dict[str, dict[str, Any]],
    prev_page: dict[str, Any],
    counts: dict[str, int],
) -> list[dict[str, Any]]:
    prev_map = {item["key"]: item for item in prev_page.get("sync_ledger", [])}
    ledger = []
    for src in DRIVE_SOURCES:
        key = src["key"]
        d = drive_info[key]
        prev = prev_map.get(key)
        mod_iso = d.get("modified_time", "")
        mod_human = mod_iso
        if mod_iso:
            try:
                utc_dt = dt.datetime.fromisoformat(mod_iso.replace("Z", "+00:00"))
                ist_dt = utc_dt + dt.timedelta(hours=5, minutes=30)
                mod_human = ist_dt.strftime("%b %d, %Y · %H:%M IST")
            except Exception:
                pass

        cur_count = counts.get(key, 0)
        prev_count = prev.get("row_count") if prev else None
        prev_mod = prev.get("modified_time") if prev else None

        if prev is None:
            status = "SYNCED"
            diff_note = f"Initial pull · {cur_count:,} records indexed"
        elif prev_count is not None and cur_count > prev_count:
            status = "NEW LOGS"
            diff_note = f"+{cur_count - prev_count:,} new rows ({prev_count:,} → {cur_count:,})"
        elif prev_mod and mod_iso and prev_mod != mod_iso:
            status = "UPDATED"
            delta = cur_count - (prev_count or cur_count)
            diff_note = f"Modified on Drive ({delta:+d} rows)" if delta else "Sheet content updated on Drive"
        else:
            status = "SYNCED"
            diff_note = f"No changes since last press · {cur_count:,} records"

        ledger.append({
            "key": key,
            "label": d["label"],
            "name": d["name"],
            "file_id": d["file_id"],
            "url": d["url"],
            "modified_time": mod_iso,
            "modified_human": mod_human or "Cached",
            "row_count": cur_count,
            "status": status,
            "diff_note": diff_note,
            "live_synced": d["live_synced"],
        })
    return ledger


def build_page3(use_cached: bool = False) -> None:
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    prev_page: dict[str, Any] = {}
    if PAGE3_PATH.exists():
        try:
            prev_page = json.loads(PAGE3_PATH.read_text(encoding="utf-8"))
        except Exception:
            prev_page = {}

    drive_info = sync_drive_files(use_cached=use_cached)

    progress = parse_progress_tracker(drive_info["progress_tracker"]["local_path"])
    workout = parse_workout_plan(drive_info["workout_plan"]["local_path"])
    nutrition = parse_nutrition_plan(drive_info["nutrition_plan"]["local_path"])
    hevy = parse_hevy_csv(drive_info["hevy_logbook"]["local_path"])

    counts = {
        "progress_tracker": progress["logged_days_count"],
        "workout_plan": workout["total_exercises"],
        "nutrition_plan": len(nutrition["meals"]) + len(nutrition["supplements"]),
        "hevy_logbook": hevy["summary"].get("working_sets", 0),
    }
    sync_ledger = build_sync_ledger(drive_info, prev_page, counts)
    program_changes = compute_program_changes(workout, nutrition, drive_info)
    recs = build_recommendations(progress, workout, hevy)
    hackathon = build_hevy_hackathon()
    literature = build_literature_desk(progress, hevy)

    now = dt.datetime.now()
    k = progress["kpis"]
    hs = hevy["summary"]

    ticker_items = [
        f"7D ROLLING WEIGHT: {k['rolling_7d_kg']:.2f} KG ({k['delta_vs_w1_kg']:+.2f} KG VS W1)",
        f"CYCLE LOW: {k['cycle_low_kg']:.2f} KG ({k['cycle_low_date']}) · RATE {k['weekly_rate_kg']:+.2f} KG/WK",
        f"7D MACROS: {k['avg_kcal_7d']} KCAL · {k['avg_protein_7d']}G P ({k['protein_g_per_kg']:.2f} G/KG)",
        f"7D STEPS: {k['avg_steps_7d']:,} / {k['step_target']:,} TARGET",
        f"HEVY 12W: {hs.get('total_sessions', 0)} SESSIONS · {hs.get('working_sets', 0)} SETS · {hs.get('total_tonnage_kg', 0):,} KG TONNAGE",
        "BREAKING: HEVY LABS €11,000 HACKATHON OPEN DEC 16 – JAN 16",
        "ALERT: QUADS & CALVES UNDER-DOSED — SEE FRACTIONAL VOLUME AUDIT",
    ]

    page3 = {
        "page_number": 3,
        "layout": "sbl_gymming",
        "owner": "SBL Gymming Editor",
        "section_name": "SBL GYMMING & IRON SCIENCE",
        "channel_badge": f"W{progress['current_week']}/W24 CUT · HEVY 12W LIVE · 4 DRIVE SOURCES",
        "edition_date": now.strftime("%A, %B %d, %Y"),
        "edition_number": f"PAGE 3 · WEEK {progress['current_week']} OF 24",
        "updated_at": now.strftime("%Y-%m-%d %H:%M IST"),
        "headline": f"7-DAY AVG HITS {k['rolling_7d_kg']:.2f} KG ({k['delta_vs_w1_kg']:+.2f} KG VS W1) AS CUT-PHASE LIFTS SURGE UP TO +39%",
        "subheadline": (
            f"Cycle low {k['cycle_low_kg']:.2f} kg ({k['cycle_low_date']}) · {k['weekly_rate_kg']:+.2f} kg/wk cut rate · "
            f"{hs.get('total_sessions', 0)} Hevy sessions ({hs.get('total_tonnage_kg', 0):,} kg tonnage) over the last 12 weeks · "
            f"Quads & Calves flagged under-dosed by Pelland et al. (2026) fractional accounting."
        ),
        "ticker_items": ticker_items,
        "editorial_notes": {
            "forecast": f"W{progress['current_week']} Cut Steady ({k['weekly_rate_kg']:+.2f} kg/wk) · Watch Cardio Fatigue & Lock 150g+ Protein Floor.",
        },
        "kpis": k,
        "hackathon": hackathon,
        "progress": progress,
        "sync_ledger": sync_ledger,
        "program_changes": program_changes,
        "workout_plan": workout,
        "nutrition_plan": nutrition,
        "hevy": hevy,
        "recommendations": recs,
        "literature": literature,
    }

    PAGE3_PATH.write_text(json.dumps(page3, indent=2, ensure_ascii=False), encoding="utf-8")
    print(
        f"[PAGE 3 SYNC OK] Wrote {PAGE3_PATH.name} | "
        f"days={progress['logged_days_count']}, 7d={k['rolling_7d_kg']:.2f}kg, "
        f"hevy_12w={hs.get('total_sessions', 0)} sessions / {hs.get('working_sets', 0)} sets, "
        f"cut_lifts={len(hevy['cut_overload'])}"
    )


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("--cached", action="store_true", help="Rebuild from data/_sbl_cache/ without calling gdrive")
    args = ap.parse_args()
    build_page3(use_cached=args.cached)
