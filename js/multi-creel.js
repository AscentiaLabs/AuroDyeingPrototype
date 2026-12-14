/**
 * Worked multi-creel order from "Multi Creel example.xlsx"
 * (CLC / SW1_SW1-26006303, 10 creels).
 * Mixing is the Master2/3 article; the sheet token keeps an empty HU--U segment
 * and does not join. Norm is the sheet's 4% (input qty = order × 1.04), not Master2.
 * workbook* fields are the sheet's Type of vessel / Lot Details.
 */
(function (global) {
  const common = {
    reqDate: "2026-10-12",
    reqNo: "ADSW1_SW1-26006303",
    segment: "RM",
    customer: "CLC CORPORATION LLP",
    subSegment: "FOLLOW BUYER'S PROTOCAL",
    weavingPO: "W02-00000094373",
    fabricSO: "S81_S81-26003587",
    fabricSOLine: "20",
    fabricProductCode: "A240B049-BAMMJ-C55005-HH01-RYD0000000-RM",
    saleOrderNo: "SW1_SW1-26006303",
    mixing: "2/40.0CCA0CCWNRT1CCCA0NRHUNA",
    normPct: 4,
    coneWeight: 0.945,
    shade: "2/40COM",
    noOfCreels: 10,
    source: "multi-creel",
  };

  const rows = [
    ["10", "WARP", 746.72, "2/40.0-CC-A0-C-CWNRT1-CCCA0NR-HU--U-NA-WTE90018-", "AH402099 ANTHRACITE", 780, 2, 745, "745*.945*2 lots", false],
    ["70", "WEFT", 606.93, "2/40.0-CC-A0-C-CWNRT1-CCCA0NR-HU--U-NA-WTE90018-", "AH402099 ANTHRACITE", 780, 2, 745, "745*.945*2 lots", false],
    ["20", "WARP", 616.04, "2/40.0-CC-A0-C-CWNRT1-CCCA0NR-HU--U-NA-WTH64574-", "AH402100 DEEP FOREST", 369, 10, 347, "347*.945*10 lots", false],
    ["30", "WARP", 1213.33, "2/40.0-CC-A0-C-CWNRT1-CCCA0NR-HU--U-NA-WTH64574-", "AH402100 DEEP FOREST", 369, 10, 347, "347*.945*10 lots", false],
    ["80", "WEFT", 1318.18, "2/40.0-CC-A0-C-CWNRT1-CCCA0NR-HU--U-NA-WTH64574-", "AH402100 DEEP FOREST", 369, 10, 347, "347*.945*10 lots", false],
    ["40", "WARP", 121.33, "2/40.0-CC-A0-C-CWNRT1-CCCA0NR-HU--U-NA-WTH73499-", "AH402101 DK NAVY", 200, 1, 221, "221*.945", true],
    ["90", "WEFT", 78.87, "2/40.0-CC-A0-C-CWNRT1-CCCA0NR-HU--U-NA-WTH73499-", "AH402101 DK NAVY", 200, 1, 221, "221*.945", true],
    ["50", "WARP", 186.68, "2/40.0-CC-A0-C-CWNRT1-CCCA0NR-HU--U-NA-WTH73500-", "AH402102 DARK SHADOW", 369, 1, 357, "357*.945", false],
    ["100", "WEFT", 137.77, "2/40.0-CC-A0-C-CWNRT1-CCCA0NR-HU--U-NA-WTH73500-", "AH402102 DARK SHADOW", 369, 1, 357, "357*.945", false],
    ["60", "WARP", 1530.78, "2/40.0-CC-A0-C-CWNRT1-CCCA0NR-HU--U-NA-WTX83118-", "AH402103 TOTAL ECLIPSE", 299, 10, 295, "295*.945*10 lot", false],
    ["110", "WEFT", 1138, "2/40.0-CC-A0-C-CWNRT1-CCCA0NR-HU--U-NA-WTX83118-", "AH402103 TOTAL ECLIPSE", 299, 10, 295, "295*.945*10 lot", false],
  ];

  const orders = rows.map((r) => ({
    ...common,
    id: `mc-L${r[0]}`,
    lineNo: r[0],
    warpWeft: r[1],
    orderQty: r[2],
    creelwiseQty: Math.round((r[2] / common.noOfCreels) * 100) / 100,
    productCode: r[3],
    labRef: r[4],
    workbookVessel: r[5],
    workbookLots: r[6],
    workbookPackages: r[7],
    workbookDetail: r[8],
    workbookInfeasible: r[9],
  }));

  const expectations = [];
  const seen = new Set();
  for (const o of orders) {
    if (seen.has(o.labRef)) continue;
    seen.add(o.labRef);
    expectations.push({
      labRef: o.labRef,
      productCode: o.productCode,
      vessel: o.workbookVessel,
      lots: o.workbookLots,
      packages: o.workbookPackages,
      detail: o.workbookDetail,
      infeasible: o.workbookInfeasible,
    });
  }

  global.AURO_MULTI_CREEL = { orders, expectations };
})(typeof window !== "undefined" ? window : globalThis);
