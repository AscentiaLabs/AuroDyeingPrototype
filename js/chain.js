/**
 * One order through grey yarn, weaving commitment, and the Stage 2 vessel plan.
 * Points sheet order: revised CR, yarn, reverse dyeing date, loom, reed, plot, greige date.
 */
(function (root) {
  const C = () => root.AuroCommitment;

  function addDays(iso, days) {
    return C().addDays(iso, days);
  }

  function shiftDays(iso, days) {
    return C().shiftDays(iso, days);
  }

  function lineNorm(line, dyeingData, overrides) {
    const ov = overrides && overrides[line.id];
    if (ov && ov.normPct != null && ov.normPct !== "") return Number(ov.normPct);
    if (line.normPct != null && line.normPct !== "") return Number(line.normPct);
    const masters = root.AuroMasters;
    if (masters && dyeingData && dyeingData.master2) {
      const hit = masters.lookupNorm(dyeingData.master2, line.mixing, line.warpWeft);
      if (hit && hit.ok) return hit.normPct;
    }
    return null;
  }

  function mixingChecks(lines, constraints, dyeingData, overrides) {
    if (!constraints || !constraints.lookupGreyYarn) return null;
    const groups = new Map();
    lines.forEach((line) => {
      const mixing = line.mixing || "";
      if (!mixing) return;
      const normPct = lineNorm(line, dyeingData, overrides);
      const qty = Number(line.orderQty) || 0;
      const need = normPct == null ? qty : qty * (1 + normPct / 100);
      const group = groups.get(mixing) || {
        mixing,
        count: constraints.countFromMixing ? constraints.countFromMixing(mixing) : "",
        warpKg: 0,
        weftKg: 0,
        needKg: 0,
        normMissing: false,
      };
      if (String(line.warpWeft || "").toUpperCase() === "WEFT") group.weftKg += qty;
      else group.warpKg += qty;
      group.needKg += need;
      if (normPct == null) group.normMissing = true;
      groups.set(mixing, group);
    });
    if (!groups.size) return null;

    const mixings = [...groups.values()].map((group) => {
      const hit = constraints.lookupGreyYarn({ mixing: group.mixing });
      const balance = hit
        ? C().yarnBalance({ stockKg: hit.stockKg, pendingKg: hit.pendingKg, needKg: group.needKg })
        : { ok: false, stockKg: null, pendingKg: null, needKg: group.needKg, difference: null };
      return {
        ...group,
        stockKg: balance.stockKg,
        pendingKg: balance.pendingKg,
        difference: balance.difference,
        ok: !!hit && balance.ok,
        yarnDate: hit ? hit.yarnDate : null,
        yarnEnd: hit ? hit.yarnEnd : null,
        matches: hit ? hit.matches : 0,
        found: !!hit,
      };
    });

    const counts = [];
    const seen = new Set();
    mixings.forEach((row) => {
      if (!row.count || seen.has(row.count) || !constraints.countBalance) return;
      seen.add(row.count);
      const countHit = constraints.countBalance(row.count);
      const needKg = mixings.filter((item) => item.count === row.count).reduce((sum, item) => sum + item.needKg, 0);
      const balance = countHit
        ? C().yarnBalance({ stockKg: countHit.stockKg, pendingKg: countHit.pendingKg, needKg })
        : { ok: false, stockKg: null, pendingKg: null, difference: null };
      counts.push({
        count: row.count,
        needKg,
        stockKg: balance.stockKg,
        pendingKg: balance.pendingKg,
        difference: balance.difference,
        ok: !!countHit && balance.ok,
        yarnDate: countHit ? countHit.yarnDate : null,
      });
    });

    const short = mixings.filter((row) => !row.ok);
    const countShort = counts.filter((row) => !row.ok);
    const yarnDates = short.map((row) => row.yarnDate).filter(Boolean).sort();
    return {
      mixings,
      counts,
      ok: short.length === 0 && countShort.length === 0,
      yarnDate: yarnDates.length ? yarnDates[yarnDates.length - 1] : null,
      needKg: mixings.reduce((sum, row) => sum + row.needKg, 0),
      stockKg: mixings.reduce((sum, row) => sum + (Number(row.stockKg) || 0), 0),
      pendingKg: mixings.reduce((sum, row) => sum + (Number(row.pendingKg) || 0), 0),
    };
  }

  function planChain(order, constraints, dyeingData, planOptions) {
    const commitApi = C();
    const rules = commitApi.defaultRules((constraints && constraints.rules) || order.rules);
    const linesIn = (order.lines || []).map((line) => ({ ...line }));

    const checks = order.yarn ? null : mixingChecks(linesIn, constraints, dyeingData, order.overrides || {});
    const needKg = checks
      ? checks.needKg
      : commitApi.greyYarnNeed(linesIn.map((line) => ({
          orderQty: line.orderQty,
          normPct: line.normPct != null ? line.normPct : 0,
        })));

    let yarn = order.yarn || null;
    if (!yarn && checks) {
      yarn = {
        stockKg: checks.stockKg,
        pendingKg: checks.pendingKg,
        needKg: checks.needKg,
        yarnDate: checks.yarnDate,
        matches: checks.mixings.reduce((sum, row) => sum + row.matches, 0),
      };
    }
    if (!yarn && constraints && constraints.lookupGreyYarn) {
      yarn = constraints.lookupGreyYarn({
        comment: order.yarnComment,
        compositeKey: order.compositeKey,
        count: order.yarnCount,
      });
    }
    const balance = checks
      ? {
          ok: checks.ok,
          stockKg: checks.stockKg,
          pendingKg: checks.pendingKg,
          needKg: checks.needKg,
          difference: checks.stockKg - checks.pendingKg,
        }
      : yarn
        ? commitApi.yarnBalance({
            stockKg: yarn.stockKg,
            pendingKg: yarn.pendingKg,
            needKg: yarn.needKg != null ? yarn.needKg : needKg,
          })
        : { ok: order.yarnOk !== false, stockKg: null, pendingKg: null, needKg, difference: null };

    const loomMatch = constraints && constraints.matchLoom ? constraints.matchLoom(order) : null;
    let matched = loomMatch && loomMatch.row;
    let loomType = order.loomType || (matched && matched.loomType) || "";
    const rateOrder = { ...order };
    if (rateOrder.metresPerDay == null && matched && matched.prodPerLoom) {
      rateOrder.metresPerDay = matched.prodPerLoom;
    }
    if (rateOrder.rpm == null && matched) rateOrder.rpm = matched.rpm;
    if (rateOrder.ppi == null && matched) rateOrder.ppi = matched.ppi;
    if (rateOrder.efficiency == null && matched) rateOrder.efficiency = matched.effPct;

    const k5Days = order.k5Days != null
      ? Number(order.k5Days)
      : (constraints && constraints.k5Days ? constraints.k5Days(order.k5Code) : null);

    const commitment = commitApi.planCommitment({
      ...rateOrder,
      loomType,
      k5Days: k5Days == null ? 0 : k5Days,
      yarnOk: balance.ok,
      yarnDate: (yarn && yarn.yarnDate) || order.yarnDate || null,
    }, rules);

    let dyeingDate = commitment.dyedYarnDate;
    const reasons = [];
    if (commitment.yarnOfferDate && commitment.yarnOfferDate > dyeingDate) {
      dyeingDate = commitment.yarnOfferDate;
      reasons.push("grey yarn");
    }

    const planFn = root.AuroPlanner && root.AuroPlanner.plan;
    let dyeing = null;
    let lines = linesIn;
    const blocked = (date, planResult) => {
      if (constraints && typeof constraints.vesselBlocked === "function") {
        return constraints.vesselBlocked(date, planResult);
      }
      return !!(planResult && planResult.capacityWarns && planResult.capacityWarns.length);
    };

    const overrides = { ...(order.overrides || {}) };
    linesIn.forEach((line) => {
      if (line.normPct == null || line.normPct === "") {
        overrides[line.id] = { ...(overrides[line.id] || {}), useMasterNorm: true };
      }
    });

    for (let step = 0; step < 90; step += 1) {
      lines = linesIn.map((line) => ({ ...line, reqDate: dyeingDate }));
      dyeing = planFn ? planFn(lines, dyeingData, overrides, order.vesselOverrides || {}, planOptions || { autoPlan: true }) : null;
      if (!dyeing || !blocked(dyeingDate, dyeing)) break;
      dyeingDate = addDays(dyeingDate, 1);
      if (!reasons.includes("vessel capacity")) reasons.push("vessel capacity");
    }

    const weaveStart = dyeingDate
      ? addDays(dyeingDate, commitment.prepDays + commitment.packDays)
      : null;
    const loomNeed = {
      loomType,
      parallelLooms: commitment.parallelLooms,
      weaveDays: commitment.weaveDays,
      finishBy: commitment.weavingCommitment,
      earliestStart: weaveStart,
    };
    let loomWindow = constraints && constraints.loomWindow
      ? constraints.loomWindow(loomNeed)
      : { start: null, end: commitment.weavingCommitment, shifted: false, plot: [] };

    if (!order.loomType && loomMatch && loomMatch.candidates && constraints && constraints.loomWindow) {
      let chosen = null;
      loomMatch.candidates.forEach((candidate) => {
        const window = constraints.loomWindow({ ...loomNeed, loomType: candidate.loomType });
        const holds = window && window.end && !window.shifted && !window.blocked;
        if (!holds) return;
        if (!chosen || candidate.score > chosen.candidate.score) {
          chosen = { candidate, window };
        }
      });
      if (chosen) {
        loomType = chosen.candidate.loomType;
        loomWindow = chosen.window;
        matched = { ...(matched || {}), ...chosen.candidate, loomType };
        if (loomMatch) loomMatch.row = matched;
      }
    }
    if (loomWindow && loomWindow.shifted) reasons.push("loom window");

    let reed = null;
    const reedCount = order.reedCount != null ? order.reedCount : order.reed;
    if (constraints && constraints.reedAvailable) {
      const stock = constraints.reedAvailable(loomType, reedCount, order.reedSpace);
      const available = stock && typeof stock === "object" ? stock.qty : stock;
      reed = commitApi.reedBuy({
        plannedLooms: order.plannedLooms || commitment.parallelLooms,
        available: available || 0,
        engaged: order.engagedReeds || 0,
        costPerReed: order.reedCost || 0,
      });
      reed.stock = stock && typeof stock === "object" ? stock : { qty: available || 0 };
      if (reed.toProcure > 0) reed.warning = "Reed stock is short. Procurement quantity is shown; no reed lead time is in the masters.";
    } else if (order.reedAvailable != null) {
      reed = commitApi.reedBuy({
        plannedLooms: order.plannedLooms || commitment.parallelLooms,
        available: order.reedAvailable,
        engaged: order.engagedReeds || 0,
        costPerReed: order.reedCost || 0,
      });
    }

    const greigeDate = loomWindow && loomWindow.end ? loomWindow.end : null;
    const offeredCommitment = greigeDate && commitment.weavingCommitment && greigeDate > commitment.weavingCommitment
      ? shiftDays(greigeDate, commitment.k5Days)
      : (loomWindow && loomWindow.shifted && loomWindow.end
        ? shiftDays(loomWindow.end, commitment.k5Days)
        : commitment.anchorDate);

    const unplanned = (dyeing && dyeing.lines ? dyeing.lines : []).filter((line) => !line.joinOk);
    const missingMixings = [...new Set(unplanned.map((line) => line.mixing).filter(Boolean))];
    const unplannedNote = missingMixings.length
      ? ` Not packed: ${missingMixings.join(", ")} missing from Master2/3.`
      : "";
    const revisedCr = order.revisedCrDate || null;
    const steps = [
      {
        n: 1,
        name: "Revised CR",
        detail: revisedCr
          ? `Order revised CR ${revisedCr}. Computed weaving CR ${commitment.weavingCommitment}.`
          : `Weaving CR ${commitment.weavingCommitment} from ${commitment.secondChoice ? "second choice" : "customer date"} minus K5.`,
      },
      {
        n: 2,
        name: "Grey yarn",
        detail: checks
          ? `Count-wise first, then each mixing. Covered: ${checks.ok ? "yes" : "no"}.${checks.yarnDate ? " Yarn date " + checks.yarnDate + "." : ""}`
          : `Stock minus pending. Covered: ${balance.ok ? "yes" : "no"}.`,
      },
      {
        n: 3,
        name: "Dyeing target",
        detail: `Reverse from weaving CR. Dyeing date ${dyeingDate}. Vessel lots ${dyeing ? dyeing.summary.length : 0}.${unplannedNote}`,
      },
      {
        n: 4,
        name: "Loom availability",
        detail: loomWindow && loomWindow.start
          ? `${loomType || "loom"} ${loomWindow.start} to ${loomWindow.end}${loomWindow.shifted ? ", shifted" : ""}.`
          : "No loom window on the plan grid.",
      },
      {
        n: 5,
        name: "Reed",
        detail: reed
          ? `Available ${reed.available}. Buy ${reed.toProcure}.`
          : "No reed lookup.",
      },
      {
        n: 6,
        name: "Loom plot",
        detail: loomWindow && loomWindow.plot && loomWindow.plot.length
          ? `${commitment.parallelLooms} loom(s) plotted ${loomWindow.start} to ${loomWindow.end}.`
          : "Nothing plotted.",
      },
      {
        n: 7,
        name: "Greige date",
        detail: greigeDate
          ? `Greige date ${greigeDate}. Commitment ${offeredCommitment}.`
          : "Greige date is open until a loom window is found.",
      },
    ];

    return {
      commitment,
      yarn: balance,
      yarnLookup: yarn,
      yarnChecks: checks,
      dyeingDate,
      lines,
      dyeing,
      loomMatch,
      loomWindow,
      reed,
      greigeDate,
      weaveStart,
      steps,
      shiftReason: reasons.join(", ") || null,
      offeredCommitment,
      needKg,
      k5Days: commitment.k5Days,
      k5Missing: k5Days == null,
      revisedCrMatch: revisedCr ? revisedCr === commitment.weavingCommitment : null,
    };
  }

  root.AuroChain = { planChain, mixingChecks };
})(typeof window !== "undefined" ? window : globalThis);
