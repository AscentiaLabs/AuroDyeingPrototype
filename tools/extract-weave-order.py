#!/usr/bin/env python3
"""Extract the Example 1 weaving order and its NEWDBAD dyeing lines.

The weaving row is the order grain. Dyeing quantities come from NEWDBAD,
not from Warp req / Weft req.
"""
from __future__ import annotations

import json
from datetime import datetime
from pathlib import Path

from openpyxl import load_workbook

ROOT = Path(__file__).resolve().parents[2]
STAGES = ROOT / "Auro Dyeing Drive folder" / "Auro Dyeing" / "Auro Stages"
OUT = Path(__file__).resolve().parents[1] / "data" / "weave-orders.json"

WEAVE = STAGES / "AI Commitent  Weaving Logic.xlsx"
DYE = STAGES / "NEWDBAD 19 Nov.xlsx"


def iso(value):
    if isinstance(value, datetime):
        return value.date().isoformat()
    if value in ("", None):
        return None
    return value


def clean(value):
    if isinstance(value, str):
        return value.strip()
    return value


def main():
    wb = load_workbook(WEAVE, data_only=True, read_only=True)
    ws = wb["Example 1"]
    rows = list(ws.iter_rows(values_only=True))
    header = [clean(h) for h in rows[0]]
    raw = {header[i]: iso(clean(rows[1][i])) for i in range(len(header)) if header[i]}

    order = {
        "id": "s81-26004190",
        "docNo": raw["DocNo."],
        "soLine": raw["SO line no"],
        "customer": raw["Customer"],
        "segment": raw["Segment"],
        "subSegment": raw["SubSegment"],
        "construction": raw["CONSTR"],
        "greyK1": raw["Grey K1"],
        "k1": raw["K1"],
        "k2": raw["K2"],
        "k3": raw["K3"],
        "k4": raw["K4"],
        "customerDate": raw["Customer Requirement Date"],
        "approvalDate": raw["LD/DL Apprv Dt."],
        "revisedCrDate": raw["Revised CR Date"],
        "weavingCrDate": raw["Weaving Cr Dt"],
        "k5Code": raw["K5"],
        "fabricLength": raw["Fabric Length"],
        "requestQty": raw["Request Qty"],
        "greigeMetres": raw["Greige to Weave Qty"],
        "balToWeave": raw["Bal.to Weave"],
        "creels": raw["No Of Creels"],
        "reed": raw["Reed"],
        "reedCount": 86,
        "reedSpace": raw["Reed Space"],
        "weave": raw["Weave"],
        "loomsQty": raw["Looms/Qty"],
        "shade": raw["Shade"],
        "dyeingSo": raw["AD SO No."],
        "dyeingRoute": raw["Dyeing Route"],
        "weavingPo": raw["Weaving Production Order no."],
        "ppComment": raw["PP Comment"],
        "warpReq": raw["Warp req"],
        "weftReq": raw["Weft Req"],
        "orgDyedYarnEnd": raw["Org Dyed Yarn End Dt"],
        "melangeNote": raw["Melange Ord.No"],
        "dyeingCycleDays": raw["Dyeing Cycle Time"],
        "prime": raw["PRIME CUSTOMER"],
    }

    dye = load_workbook(DYE, data_only=True, read_only=True)
    sheet = dye[dye.sheetnames[0]]
    dye_rows = sheet.iter_rows(values_only=True)
    dye_header = [clean(h) for h in next(dye_rows)]
    lines = []
    fabric_so = "S81_S81-26004190"
    for row in dye_rows:
        rec = {dye_header[i]: iso(clean(row[i])) for i in range(len(dye_header)) if dye_header[i]}
        if rec.get("Fabric Sale Order No") != fabric_so:
            continue
        cone = rec.get("Wt/Cone") or 0
        lines.append({
            "id": f"s81-L{rec['Line No']}",
            "reqDate": rec.get("Req Date"),
            "reqNo": rec.get("Req No"),
            "lineNo": str(rec.get("Line No")),
            "segment": rec.get("Segment"),
            "customer": rec.get("Org. Customer Name") or rec.get("Customer"),
            "subSegment": rec.get("Sub Segment"),
            "weavingPO": rec.get("Weaving Production Order no."),
            "fabricSO": rec.get("Fabric Sale Order No"),
            "fabricSOLine": str(rec.get("Fabric sale order line no.")),
            "fabricProductCode": rec.get("Fabric Product Code"),
            "saleOrderNo": rec.get("Sale Order No."),
            "orderQty": rec.get("Ttl Order Qty"),
            "productCode": rec.get("Product Code"),
            "labRef": rec.get("Labref receipe"),
            "mixing": rec.get("Mixing"),
            "normPct": None,
            "coneWeight": cone if cone else None,
            "shade": rec.get("Shade"),
            "shadeCode": rec.get("Shade Code"),
            "warpWeft": rec.get("Warp/Weft"),
            "lenPerCone": rec.get("Len per cone") or 0,
            "noOfCreels": rec.get("No of Creels") or 1,
            "creelwiseQty": rec.get("Creelwise Total order Qty"),
            "pendingToDye": rec.get("Pending To Dye Shade"),
            "cummPendingToDye": rec.get("Cumm Pending To Dye"),
            "yarnKeyMatched": rec.get("YARN KEY MATCHED"),
            "greyYarnAllocation": rec.get("GREY YARN ALLOCATION STATUS"),
            "greyYarnReqEnd": rec.get("Grey yarn Reqd End Date"),
            "orgDyedYarnEnd": rec.get("Org Desp Date Complete"),
            "source": "NEWDBAD 19 Nov",
        })

    # Weft cone weight is blank on the dyeing row. Use the warp cone on the same product code.
    cones = {}
    for line in lines:
        if line["coneWeight"]:
            cones.setdefault(line["productCode"], line["coneWeight"])
    for line in lines:
        if not line["coneWeight"]:
            line["coneWeight"] = cones.get(line["productCode"])

    lines.sort(key=lambda line: int(line["lineNo"]))
    payload = {
        "source": ["AI Commitent  Weaving Logic.xlsx / Example 1", "NEWDBAD 19 Nov.xlsx"],
        "note": "Warp req and Weft req stay on the order. Yarn kilograms come from the dyeing lines.",
        "orders": [{"order": order, "lines": lines}],
    }
    OUT.write_text(json.dumps(payload, indent=2) + "\n")
    print(f"wrote {OUT} lines={len(lines)} kg={sum(l['orderQty'] for l in lines):.2f}")


if __name__ == "__main__":
    main()
