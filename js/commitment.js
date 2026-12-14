/**
 * Stage 1/3 reverse-schedule math from the December weaving-logic workbook.
 * Cell formulas win over the Points sheet where the two disagree.
 */
(function (root) {
  const DEFAULT_RULES = {
    loomMultiple: 36.58,
    secondChoiceGateDays: 35,
    secondChoiceDays: 45,
    prepDays: 4,
    packDays: 2,
    secondChoiceExtraDays: 4,
    splitAfterDays: 20,
    yarnPushDays: 10,
    targetBeamM: 3000,
    minBeamAjM: 2500,
    minBeamRapierM: 2000,
  };

  function defaultRules(overrides) {
    return { ...DEFAULT_RULES, ...(overrides || {}) };
  }

  function parseIso(iso) {
    return Date.parse(String(iso).slice(0, 10) + "T00:00:00Z");
  }

  function toIso(ms) {
    return new Date(ms).toISOString().slice(0, 10);
  }

  function addDays(iso, days) {
    if (!iso) return null;
    return toIso(parseIso(iso) + Number(days) * 86400000);
  }

  function daysBetween(fromIso, toIsoDate) {
    return (parseIso(toIsoDate) - parseIso(fromIso)) / 86400000;
  }

  /** Calendar date nearest the fractional offset. */
  function shiftDays(iso, days) {
    if (!iso) return null;
    const ms = parseIso(iso) + Number(days) * 86400000;
    return toIso(Math.round(ms / 86400000) * 86400000);
  }

  function loomMetresPerDay(spec, rules) {
    const r = defaultRules(rules);
    if (spec && spec.metresPerDay != null && spec.metresPerDay !== "") {
      return Number(spec.metresPerDay);
    }
    const rpm = Number(spec && spec.rpm);
    const ppi = Number(spec && spec.ppi);
    let eff = Number(spec && spec.efficiency);
    if (!Number.isFinite(rpm) || !Number.isFinite(ppi) || ppi === 0 || !Number.isFinite(eff)) {
      return null;
    }
    if (eff > 1) eff = eff / 100;
    const multiple = spec.multiple != null ? Number(spec.multiple) : r.loomMultiple;
    return (rpm * multiple * eff) / ppi;
  }

  function minBeam(family, rules) {
    const r = defaultRules(rules);
    const f = String(family || "").toUpperCase();
    if (f === "AJ" || f.indexOf("AIR") >= 0) return r.minBeamAjM;
    if (f === "RP" || f.indexOf("RAPIER") >= 0) return r.minBeamRapierM;
    return r.minBeamRapierM;
  }

  function chooseBeams(order, metresPerDay, rules) {
    const r = defaultRules(rules);
    const metres = Number(order.greigeMetres) || 0;
    const creels = Math.max(1, Number(order.creels) || 1);
    const rate = Number(metresPerDay) || 0;
    const unsplitDays = rate > 0 ? metres / rate : 0;
    const forced = order.forceParallelLooms != null ? Number(order.forceParallelLooms) : null;

    if (forced && forced > 0) {
      const beams = forced;
      const beamLength = metres / beams;
      return {
        beamCount: beams,
        beamLength,
        parallelLooms: beams,
        weaveDays: rate > 0 ? beamLength / rate : 0,
        taperDays: order.includeTaper ? beams : 0,
        split: beams > 1,
        unsplitDays,
      };
    }

    if (!(unsplitDays > r.splitAfterDays) || creels < 1) {
      return {
        beamCount: 1,
        beamLength: metres,
        parallelLooms: 1,
        weaveDays: unsplitDays,
        taperDays: 0,
        split: false,
        unsplitDays,
      };
    }

    const minLen = minBeam(order.loomFamily, r);
    const candidates = [creels * 2, creels * 3].map((beams) => ({
      beams,
      length: metres / beams,
    }));
    const viable = candidates.filter((c) => c.length + 1e-6 >= minLen);
    const pool = viable.length ? viable : candidates;
    pool.sort((a, b) => Math.abs(a.length - r.targetBeamM) - Math.abs(b.length - r.targetBeamM));
    const pick = pool[0];
    return {
      beamCount: pick.beams,
      beamLength: pick.length,
      parallelLooms: pick.beams,
      weaveDays: rate > 0 ? pick.length / rate : 0,
      taperDays: pick.beams,
      split: true,
      unsplitDays,
      belowMinBeam: pick.length + 1e-6 < minLen,
    };
  }

  function greyYarnNeed(lines) {
    return (lines || []).reduce((sum, line) => {
      const qty = Number(line.orderQty) || 0;
      const norm = Number(line.normPct) || 0;
      return sum + qty * (1 + norm / 100);
    }, 0);
  }

  function yarnBalance({ stockKg, pendingKg, needKg }) {
    const stock = Number(stockKg) || 0;
    const pending = Number(pendingKg) || 0;
    const need = Number(needKg) || 0;
    const difference = stock - pending;
    return {
      stockKg: stock,
      pendingKg: pending,
      needKg: need,
      difference,
      ok: difference + 1e-6 >= need,
    };
  }

  function reedBuy({ plannedLooms, available, engaged, costPerReed }) {
    const planned = Number(plannedLooms) || 0;
    const avail = Number(available) || 0;
    const used = Number(engaged) || 0;
    const toProcure = Math.max(0, planned - avail - used);
    const rate = Number(costPerReed) || 0;
    return { plannedLooms: planned, available: avail, engaged: used, toProcure, cost: toProcure * rate };
  }

  function planCommitment(order, rules) {
    const r = defaultRules(rules);
    const customerDate = order.customerDate;
    const approvalDate = order.approvalDate;
    const k5Days = Number(order.k5Days) || 0;
    const gapDays = customerDate && approvalDate ? daysBetween(approvalDate, customerDate) : null;
    const yarnOk = order.yarnOk !== false;
    const shortWindow = gapDays != null && gapDays < r.secondChoiceGateDays;
    const secondChoice = shortWindow || !yarnOk;
    const anchorDate = secondChoice && approvalDate
      ? addDays(approvalDate, r.secondChoiceDays)
      : customerDate;
    const weavingCommitment = shiftDays(anchorDate, -k5Days);
    const rate = loomMetresPerDay(order, r);
    const beams = chooseBeams(order, rate, r);
    const extraDays = secondChoice ? r.secondChoiceExtraDays : 0;
    const dyedOffsetDays = beams.weaveDays + beams.taperDays + r.prepDays + r.packDays + extraDays;
    const dyedYarnDate = shiftDays(weavingCommitment, -dyedOffsetDays);

    let yarnOfferDate = null;
    if (!yarnOk && order.yarnDate && dyedYarnDate) {
      const lead = daysBetween(order.yarnDate, dyedYarnDate);
      if (lead < r.yarnPushDays) yarnOfferDate = addDays(order.yarnDate, r.yarnPushDays);
    }

    return {
      gapDays,
      secondChoice,
      secondChoiceReason: !yarnOk ? "grey yarn unavailable" : shortWindow ? "customer window under 35 days" : null,
      anchorDate,
      k5Days,
      weavingCommitment,
      metresPerDay: rate,
      unsplitDays: beams.unsplitDays,
      beamCount: beams.beamCount,
      beamLength: beams.beamLength,
      parallelLooms: beams.parallelLooms,
      weaveDays: beams.weaveDays,
      taperDays: beams.taperDays,
      split: beams.split,
      belowMinBeam: !!beams.belowMinBeam,
      prepDays: r.prepDays,
      packDays: r.packDays,
      extraDays,
      dyedOffsetDays,
      dyedYarnDate,
      yarnOfferDate,
      rules: r,
    };
  }

  root.AuroCommitment = {
    DEFAULT_RULES,
    defaultRules,
    addDays,
    daysBetween,
    shiftDays,
    loomMetresPerDay,
    chooseBeams,
    greyYarnNeed,
    yarnBalance,
    reedBuy,
    planCommitment,
  };
})(typeof window !== "undefined" ? window : globalThis);
