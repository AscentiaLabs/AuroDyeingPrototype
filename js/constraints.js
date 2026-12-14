/**
 * Lookups over the extracted Stage 1/3 snapshots.
 * A miss returns null so the order form can stay editable.
 */
(function (root) {
  function norm(value) {
    return String(value || "").trim().toUpperCase();
  }

  function reedFamily(loomType) {
    const t = norm(loomType);
    if (t.includes("OPTIMAX") || t.includes("ITEMA") || t.includes("ULTIMAX")) return "ItemaOptimax";
    if (t.includes("GAMM") || t.includes("GMX")) return "Gamma";
    if (t.includes("DORNIER")) return "Dornier";
    if (t.includes("ZAX") || t.includes("TSUDAKOMA") || t.includes("TOYOTA")) return "Zax";
    return null;
  }

  function createConstraints(snapshot) {
    const data = snapshot || {};
    const k5 = (data.k5 && data.k5.daysByCode) || {};
    const reeds = (data.reeds && data.reeds.records) || [];
    const yarnRows = (data.greyYarn && data.greyYarn.rows) || [];
    const loomRows = (data.loomPlan && data.loomPlan.rows) || [];
    const loomDates = (data.loomPlan && data.loomPlan.dates) || [];
    const loomTypes = (data.loomTypes && data.loomTypes.types) || [];
    const rules = root.AuroCommitment ? root.AuroCommitment.defaultRules(data.rules) : data.rules || {};

    function k5Days(code) {
      if (!code) return null;
      if (Object.prototype.hasOwnProperty.call(k5, code)) return k5[code];
      const hit = Object.keys(k5).find((k) => norm(k) === norm(code));
      return hit ? k5[hit] : null;
    }

    function compactKey(value) {
      return String(value || "").toUpperCase().replace(/[^A-Z0-9/]/g, "");
    }

    function countFromMixing(mixing) {
      const hit = String(mixing || "").match(/^(\d+\/\d+(?:\.\d+)?)/);
      return hit ? hit[1] : "";
    }

    function articleBalance(rows) {
      const articles = new Map();
      rows.forEach((row) => {
        const key = row.compositeKey || row.newCompositeKey || row.so || "";
        const prev = articles.get(key) || {
          stockKg: 0,
          pendingKg: 0,
          yarnDate: null,
          yarnEnd: null,
          perDayFlow: null,
          count: row.count || "",
          compositeKey: row.compositeKey || "",
          matches: 0,
        };
        prev.stockKg = Math.max(prev.stockKg, Number(row.cummStock) || Number(row.articleStock) || 0);
        prev.pendingKg = Math.max(prev.pendingKg, Number(row.dbydPending) || 0);
        prev.matches += 1;
        if (row.mktStart && (!prev.yarnDate || row.mktStart < prev.yarnDate)) {
          prev.yarnDate = row.mktStart;
          prev.yarnEnd = row.mktEnd || null;
          prev.perDayFlow = row.perDayFlow || null;
        }
        articles.set(key, prev);
      });
      const list = [...articles.values()];
      const dated = list.filter((row) => row.yarnDate).sort((a, b) => a.yarnDate.localeCompare(b.yarnDate));
      const first = dated[0] || list[0] || null;
      return {
        matches: rows.length,
        articles: list.length,
        stockKg: list.reduce((sum, row) => sum + row.stockKg, 0),
        pendingKg: list.reduce((sum, row) => sum + row.pendingKg, 0),
        yarnDate: first ? first.yarnDate : null,
        yarnEnd: first ? first.yarnEnd : null,
        perDayFlow: first ? first.perDayFlow : null,
        count: first ? first.count : "",
        compositeKey: first ? first.compositeKey : "",
      };
    }

    function lookupGreyYarn(query) {
      const q = query || {};
      const comment = norm(q.comment);
      const key = compactKey(q.compositeKey || q.mixing);
      const count = norm(q.count);
      let hits = yarnRows;
      if (comment) hits = hits.filter((r) => norm(r.comment1) === comment || norm(r.so) === comment);
      else if (key) {
        hits = hits.filter((r) => compactKey(r.compositeKey) === key || compactKey(r.newCompositeKey) === key);
      } else if (count) hits = hits.filter((r) => norm(r.count) === count);
      else return null;
      if (!hits.length) return null;
      const balance = articleBalance(hits);
      const dated = hits.filter((r) => r.mktStart).sort((a, b) => a.mktStart.localeCompare(b.mktStart));
      const first = dated[0] || hits[0];
      return {
        ...balance,
        comment1: first.comment1 || "",
        count: balance.count || first.count || "",
        compositeKey: balance.compositeKey || first.compositeKey || "",
      };
    }

    function countBalance(count) {
      const want = norm(count);
      if (!want) return null;
      const hits = yarnRows.filter((row) => norm(row.count) === want);
      if (!hits.length) return null;
      return { count: want, ...articleBalance(hits) };
    }

    function reedAvailable(loomType, reedCount, widthIn) {
      const family = reedFamily(loomType);
      const count = Number(reedCount);
      if (!family || !Number.isFinite(count)) return null;
      const width = widthIn == null || widthIn === "" ? null : Number(widthIn);
      const pool = reeds.filter((r) => r.family === family && Number(r.reedCount) === count);
      if (!pool.length) return { family, qty: 0, matched: false };
      if (width != null && Number.isFinite(width)) {
        const exact = pool.filter((r) => r.widthIn != null && Math.abs(Number(r.widthIn) - width) < 0.2);
        if (exact.length) {
          return { family, qty: exact.reduce((s, r) => s + Number(r.qty || 0), 0), matched: true, widthIn: width };
        }
      }
      const totals = pool.filter((r) => r.widthIn == null);
      const qty = (totals.length ? totals : pool).reduce((s, r) => s + Number(r.qty || 0), 0);
      return { family, qty, matched: true, widthIn: width };
    }

    function fleetFor(loomType) {
      const t = norm(loomType);
      const hit = loomTypes.find((row) => norm(row.subgroup) && t.includes(norm(row.subgroup).slice(0, 12)));
      if (hit) return Number(hit.available) || 0;
      const family = t.includes("RAPIER") || t.includes("GAMM") || t.includes("OPTIMAX") || t.includes("ITEMA") ? "RP" : "AJ";
      return loomTypes.filter((row) => row.family === family).reduce((s, row) => s + (Number(row.available) || 0), 0);
    }

    function bookedOn(loomType, date) {
      const t = norm(loomType);
      return loomRows.reduce((sum, row) => {
        if (t && !norm(row.loomType).includes(t) && !t.includes(norm(row.loomType))) return sum;
        return sum + (Number(row.cells && row.cells[date]) || 0);
      }, 0);
    }

    function loomWindow(need) {
      const days = Math.max(1, Math.ceil(Number(need.weaveDays) || 1));
      const parallel = Math.max(1, Number(need.parallelLooms) || 1);
      const loomType = need.loomType || "";
      const fleet = fleetFor(loomType);
      const dates = loomDates.length ? loomDates : [];
      const earliest = need.earliestStart || null;
      if (!dates.length) {
        return { start: need.finishBy, end: need.finishBy, shifted: false, fleet, unknown: true, plot: [] };
      }
      function fits(startIdx) {
        if (startIdx < 0 || startIdx + days > dates.length) return false;
        if (earliest && dates[startIdx] < earliest) return false;
        for (let i = 0; i < days; i += 1) {
          const free = fleet - bookedOn(loomType, dates[startIdx + i]);
          if (free < parallel) return false;
        }
        return true;
      }
      function plot(startIdx) {
        const rows = [];
        for (let i = 0; i < days; i += 1) {
          const date = dates[startIdx + i];
          const booked = bookedOn(loomType, date);
          rows.push({
            date,
            booked,
            free: fleet - booked,
            assigned: parallel,
          });
        }
        return rows;
      }
      const finish = need.finishBy;
      let preferred = -1;
      for (let i = 0; i <= dates.length - days; i += 1) {
        const end = dates[i + days - 1];
        if (finish && end > finish) break;
        if (fits(i)) preferred = i;
      }
      if (preferred >= 0) {
        return {
          start: dates[preferred],
          end: dates[preferred + days - 1],
          shifted: false,
          fleet,
          plot: plot(preferred),
        };
      }
      for (let i = 0; i <= dates.length - days; i += 1) {
        if (!fits(i)) continue;
        return {
          start: dates[i],
          end: dates[i + days - 1],
          shifted: !finish || dates[i + days - 1] > finish,
          fleet,
          wantedEnd: finish || null,
          plot: plot(i),
        };
      }
      return { start: null, end: null, shifted: true, fleet, wantedEnd: finish || null, blocked: true, plot: [] };
    }

    function matchLoom(order) {
      const construction = norm(order && order.construction);
      const grey = norm(order && order.greyK1);
      const reed = norm(order && (order.reed || order.reedCount)).replace(/\s/g, "");
      const space = order && order.reedSpace != null && order.reedSpace !== "" ? Number(order.reedSpace) : null;
      const hint = norm(order && order.loomsQty);
      const scored = loomRows.map((row) => {
        let score = 0;
        const reasons = [];
        if (construction && norm(row.construction) === construction) {
          score += 8;
          reasons.push("construction");
        }
        if (grey && norm(row.greyK1) === grey) {
          score += 3;
          reasons.push("grey K1");
        } else if (grey && norm(row.greyK1).slice(0, 8) === grey.slice(0, 8)) {
          score += 1;
          reasons.push("grey K1 family");
        }
        const rowReed = norm(row.reed).replace(/\s/g, "");
        if (reed && (rowReed === reed || rowReed.startsWith(reed + "/") || reed.startsWith(rowReed))) {
          score += 2;
          reasons.push("reed");
        }
        if (space != null && Number.isFinite(space) && Math.abs(Number(row.reedSpace) - space) < 0.2) {
          score += 2;
          reasons.push("reed space");
        }
        const type = norm(row.loomType);
        if (hint.includes("2C") && type.includes("2C")) score += 1;
        if (hint.includes("4C") && type.includes("4C")) score += 1;
        return { row, score, reasons };
      }).filter((item) => item.score >= 8);

      scored.sort((a, b) => {
        if (b.score !== a.score) return b.score - a.score;
        const planned = (Number(b.row.plannedLooms) || 0) - (Number(a.row.plannedLooms) || 0);
        if (planned) return planned;
        return (Number(b.row.prodPerLoom) || 0) - (Number(a.row.prodPerLoom) || 0);
      });
      const best = scored[0] || null;
      return {
        matched: !!best,
        score: best ? best.score : 0,
        reasons: best ? best.reasons : [],
        row: best ? {
          greyK1: best.row.greyK1,
          loomType: best.row.loomType,
          reed: best.row.reed,
          reedSpace: best.row.reedSpace,
          construction: best.row.construction,
          rpm: best.row.rpm,
          effPct: best.row.effPct,
          ppi: best.row.ppi,
          prodPerLoom: best.row.prodPerLoom,
          plannedLooms: best.row.plannedLooms,
          loomDays: best.row.loomDays,
          balToWeave: best.row.balToWeave,
        } : null,
        candidates: scored.slice(0, 4).map((item) => ({
          greyK1: item.row.greyK1,
          loomType: item.row.loomType,
          prodPerLoom: item.row.prodPerLoom,
          plannedLooms: item.row.plannedLooms,
          score: item.score,
        })),
      };
    }

    return {
      rules,
      k5Days,
      lookupGreyYarn,
      countBalance,
      countFromMixing,
      reedAvailable,
      loomWindow,
      matchLoom,
      reedFamily,
      snapshot: data,
    };
  }

  async function loadConstraints() {
    const names = ["k5", "loom-types", "reed-stock", "grey-yarn", "loom-plan"];
    const keys = ["k5", "loomTypes", "reeds", "greyYarn", "loomPlan"];
    const loaded = {};
    await Promise.all(names.map(async (name, i) => {
      const res = await fetch("data/" + name + ".json");
      if (!res.ok) throw new Error("Could not load " + name);
      loaded[keys[i]] = await res.json();
    }));
    return createConstraints(loaded);
  }

  root.AuroConstraints = { createConstraints, loadConstraints, reedFamily };
})(typeof window !== "undefined" ? window : globalThis);
