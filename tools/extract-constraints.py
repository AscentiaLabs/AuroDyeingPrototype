#!/usr/bin/env python3
"""Extract Stage 1/3 constraint snapshots into Prototype/data/*.json.

Sources (read-only):
  Auro Dyeing/Processing lead time master.xlsx
  Auro Dyeing/Type of Looms master.xlsx
  Auro Stages/Reed Stock-9.10.2026.xlsx
  Auro Stages/DBGREYYARN 19 Nov.xls
  Auro Stages/DBLoomPlanning 19 Nov.xls

Loom-grid date cells are loom counts, not metres. Confirmed against
Pl looms: the sum of a row's date cells equals that row's planned looms.
"""
from __future__ import annotations

import json
import re
from datetime import datetime, timedelta
from pathlib import Path

import xlrd
from openpyxl import load_workbook

ROOT = Path(__file__).resolve().parents[2]
STAGES = ROOT / "Auro Dyeing Drive folder" / "Auro Dyeing" / "Auro Stages"
DYEING = ROOT / "Auro Dyeing Drive folder" / "Auro Dyeing"
OUT = Path(__file__).resolve().parents[1] / "data"

EXCEL_EPOCH = datetime(1899, 12, 30)
MONTHS = {
    "Jan": 1, "Feb": 2, "Mar": 3, "Apr": 4, "May": 5, "Jun": 6,
    "Jul": 7, "Aug": 8, "Sep": 9, "Oct": 10, "Nov": 11, "Dec": 12,
}


def iso_excel(value, datemode=0):
    if value in ("", None):
        return None
    if isinstance(value, datetime):
        return value.date().isoformat()
    if isinstance(value, (int, float)) and value > 20000:
        base = EXCEL_EPOCH if datemode == 0 else datetime(1904, 1, 1)
        return (base + timedelta(days=float(value))).date().isoformat()
    text = str(value).strip()
    for fmt in ("%Y-%m-%d", "%d-%b-%Y", "%d.%m.%Y"):
        try:
            return datetime.strptime(text[:10], fmt).date().isoformat()
        except ValueError:
            pass
    return None


def clean(value):
    if value is None:
        return ""
    if isinstance(value, float) and value.is_integer():
        return str(int(value))
    return str(value).strip()


def num(value):
    if value in ("", None):
        return None
    if isinstance(value, (int, float)):
        return float(value)
    text = str(value).strip().replace(",", "")
    try:
        return float(text)
    except ValueError:
        return None


def write_json(name, payload):
    OUT.mkdir(parents=True, exist_ok=True)
    path = OUT / name
    path.write_text(json.dumps(payload, separators=(",", ":")), encoding="utf-8")
    print(f"wrote {path.name} ({path.stat().st_size} bytes)")


def extract_k5():
    wb = load_workbook(DYEING / "Processing lead time master.xlsx", data_only=True, read_only=True)
    ws = wb.active
    rows = {}
    for i, row in enumerate(ws.iter_rows(values_only=True)):
        if i < 2:
            continue
        code = clean(row[0]) if row else ""
        days = num(row[1]) if row and len(row) > 1 else None
        if code and days is not None:
            rows[code] = round(days, 4)
    wb.close()
    write_json("k5.json", {"source": "Processing lead time master.xlsx", "daysByCode": rows})


def extract_loom_types():
    wb = load_workbook(DYEING / "Type of Looms master.xlsx", data_only=True, read_only=True)
    ws = wb.active
    types = []
    last_family = ""
    last_name = ""
    for i, row in enumerate(ws.iter_rows(values_only=True)):
        if i == 0:
            continue
        family = clean(row[0]) or last_family
        name = clean(row[1]) or last_name
        subgroup = clean(row[2]) if len(row) > 2 else ""
        available = num(row[8]) if len(row) > 8 else None
        if family:
            last_family = family
        if name:
            last_name = name
        if not subgroup and available is None:
            continue
        types.append({
            "family": family,
            "loomType": name,
            "subgroup": subgroup,
            "width": clean(row[3]) if len(row) > 3 else "",
            "colours": num(row[4]) if len(row) > 4 else None,
            "shafts": num(row[7]) if len(row) > 7 else None,
            "available": available if available is not None else 0,
        })
    wb.close()
    write_json("loom-types.json", {"source": "Type of Looms master.xlsx", "types": types})


def parse_width(label):
    text = clean(label).replace("''", '"').replace("“", '"')
    m = re.search(r"(\d+(?:\.\d+)?)", text)
    return float(m.group(1)) if m else None


def extract_reeds():
    wb = load_workbook(STAGES / "Reed Stock-9.10.2026.xlsx", data_only=True)
    records = []

    def add(family, count, width, qty, note=""):
        q = num(qty)
        if count is None or q is None or q == 0:
            return
        if isinstance(qty, str) and not re.fullmatch(r"\d+(?:\.\d+)?", qty.strip()):
            return
        records.append({
            "family": family,
            "reedCount": count,
            "widthIn": width,
            "qty": q,
            "note": note,
        })

    # Zax: colour totals plus length-wise blocks.
    ws = wb["Zax"]
    zax_widths = {}
    for col in range(9, 23):
        w = parse_width(ws.cell(4, col).value)
        if w:
            zax_widths[col] = w
    for r in range(5, ws.max_row + 1):
        count = num(ws.cell(r, 2).value)
        if count is None:
            continue
        add("Zax", count, None, ws.cell(r, 7).value, "colour total")
        tsk = num(ws.cell(r, 8).value)
        if tsk:
            add("Zax-TSK-9200", count, 2285, tsk, "2285mm")
        for col, width in zax_widths.items():
            add("Zax", count, width, ws.cell(r, col).value, "length")

    # Gamma-x length wise, plus Dornier reed column.
    ws = wb["Gammx"]
    g_widths = {}
    for col in range(3, 21):
        w = parse_width(ws.cell(4, col).value)
        if w:
            g_widths[col] = w
    for r in range(7, ws.max_row + 1):
        count = num(ws.cell(r, 2).value)
        if count is None:
            continue
        add("Gamma", count, None, ws.cell(r, 21).value, "total")
        for col, width in g_widths.items():
            add("Gamma", count, width, ws.cell(r, col).value, "length")
        add("Dornier", count, 65, ws.cell(r, 22).value, "dornier")

    ws = wb["Itema & Optimax"]
    i_widths = {}
    for col in range(3, 23):
        w = parse_width(ws.cell(4, col).value)
        if w:
            i_widths[col] = w
    for r in range(6, ws.max_row + 1):
        count = num(ws.cell(r, 2).value)
        if count is None:
            continue
        for col, width in i_widths.items():
            add("ItemaOptimax", count, width, ws.cell(r, col).value, "length")

    wb.close()
    write_json("reed-stock.json", {
        "source": "Reed Stock-9.10.2026.xlsx",
        "asOf": "2026-10-09",
        "records": records,
    })


def extract_grey_yarn():
    book = xlrd.open_workbook(STAGES / "DBGREYYARN 19 Nov.xls")
    sh = book.sheet_by_index(0)
    rows = []
    for r in range(1, sh.nrows):
        start = iso_excel(sh.cell_value(r, 82), book.datemode)
        end = iso_excel(sh.cell_value(r, 83), book.datemode)
        qty = num(sh.cell_value(r, 15)) or num(sh.cell_value(r, 25)) or 0
        flow = None
        if start and end:
            span = (datetime.fromisoformat(end) - datetime.fromisoformat(start)).days
            if span > 0 and qty:
                flow = round(qty / span, 4)
        rows.append({
            "so": clean(sh.cell_value(r, 0)),
            "line": num(sh.cell_value(r, 1)),
            "count": clean(sh.cell_value(r, 3)),
            "compositeKey": clean(sh.cell_value(r, 22)),
            "newCompositeKey": clean(sh.cell_value(r, 89)),
            "comment1": clean(sh.cell_value(r, 54)),
            "customer": clean(sh.cell_value(r, 18)),
            "orderQty": qty,
            "balToSpun": num(sh.cell_value(r, 26)) or 0,
            "articleStock": num(sh.cell_value(r, 40)) or 0,
            "cummStock": num(sh.cell_value(r, 68)) or 0,
            "dbydPending": num(sh.cell_value(r, 66)) or 0,
            "dbpdPending": num(sh.cell_value(r, 65)) or 0,
            "mktStart": start,
            "mktEnd": end,
            "perDayFlow": flow,
        })
    book.release_resources()
    write_json("grey-yarn.json", {
        "source": "DBGREYYARN 19 Nov.xls",
        "note": "Article stock columns are zero on this snapshot. Cumm Stock is the populated article balance.",
        "rows": rows,
    })


def header_date(label):
    text = clean(label)
    m = re.fullmatch(r"(\d{1,2})-([A-Za-z]{3})", text)
    if not m:
        return None
    day = int(m.group(1))
    month = MONTHS.get(m.group(2).title())
    if not month:
        return None
    year = 2026 if month >= 11 else 2027
    return f"{year:04d}-{month:02d}-{day:02d}"


def extract_loom_plan():
    book = xlrd.open_workbook(STAGES / "DBLoomPlanning 19 Nov.xls")
    sh = book.sheet_by_index(0)
    headers = [clean(sh.cell_value(0, c)) for c in range(sh.ncols)]
    date_cols = []
    for c, h in enumerate(headers):
        iso = header_date(h)
        if iso:
            date_cols.append((c, iso))

    # Unit check: date cells are loom counts.
    checked = 0
    matched = 0
    rows = []
    for r in range(1, sh.nrows):
        loom = clean(sh.cell_value(r, 6))
        if not loom and not num(sh.cell_value(r, 10)):
            continue
        cells = {}
        cell_sum = 0.0
        for c, iso in date_cols:
            v = num(sh.cell_value(r, c))
            if v:
                cells[iso] = v
                cell_sum += v
        planned = num(sh.cell_value(r, 24)) or 0
        if planned:
            checked += 1
            if abs(cell_sum - planned) < 0.6:
                matched += 1
        eff = num(sh.cell_value(r, 18))
        rows.append({
            "greyK1": clean(sh.cell_value(r, 4)),
            "lineNo": num(sh.cell_value(r, 5)),
            "loomType": loom,
            "reed": clean(sh.cell_value(r, 13)),
            "reedSpace": num(sh.cell_value(r, 15)),
            "construction": clean(sh.cell_value(r, 16)),
            "rpm": num(sh.cell_value(r, 17)),
            "effPct": eff,
            "ppi": num(sh.cell_value(r, 19)),
            "prodPerLoom": num(sh.cell_value(r, 20)),
            "orderQty": num(sh.cell_value(r, 21)),
            "balToWeave": num(sh.cell_value(r, 9)),
            "plan": num(sh.cell_value(r, 10)),
            "loomDays": num(sh.cell_value(r, 23)),
            "plannedLooms": planned,
            "runningLooms": num(sh.cell_value(r, 25)),
            "cells": cells,
        })
    book.release_resources()
    write_json("loom-plan.json", {
        "source": "DBLoomPlanning 19 Nov.xls",
        "cellUnit": "looms",
        "unitCheck": {"rowsWithPlannedLooms": checked, "sumEqualsPlannedLooms": matched},
        "dates": [iso for _, iso in date_cols],
        "rows": rows,
    })
    print(f"loom cell unit check: {matched}/{checked} planned rows have date-sum == Pl looms")


def main():
    extract_k5()
    extract_loom_types()
    extract_reeds()
    extract_grey_yarn()
    extract_loom_plan()


if __name__ == "__main__":
    main()
