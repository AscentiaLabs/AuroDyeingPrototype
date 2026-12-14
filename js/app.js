/**
 * Auro Stage-2 interactive planner UI.
 * Data health → clubbing → vessels → capacity → Summary 1 CSV.
 */
(function () {
  const STORAGE_KEY = "auroPrototype.s2.v1";
  const seedData = window.AURO_DATA;
  const {
    plan,
    runAcceptance,
    inputQuantity,
    groupKey,
    bookableCapacities,
    joinCoverage,
    normSourceBadge,
    lotsForHeatCell,
    summaryToCsv,
    runMultiCreelCheck,
  } = window.AuroPlanner;
  const {
    lookupNorm,
    lookupConeWeight,
    cloneMasters,
    recomputeCapDay,
    upsertMaster2,
    upsertMaster3,
  } = window.AuroMasters;
  const dateFmt = new Intl.DateTimeFormat(undefined, {
    year: "numeric",
    month: "short",
    day: "numeric",
  });
  const numFmt = (d = 2) =>
    new Intl.NumberFormat(undefined, { maximumFractionDigits: d, minimumFractionDigits: 0 });

  const VIEWS = {
    stage3: {
      crumb: "Weaving",
      title: "Plan the weaving order",
      desc: "Customer date back through K5, looms, dyeing, and the greige date.",
    },
    stage1: {
      crumb: "Grey yarn",
      title: "Grey yarn cover",
      desc: "Count-wise pending first, then stock. A shortfall uses the marketing date.",
    },
    stage2: {
      crumb: "Yarn dyeing",
      title: "Dyeing lines",
      desc: "Warp and weft lines for this order. Club them, then pack vessels.",
    },
    vessels: {
      crumb: "Vessel plan",
      title: "Vessel plan",
      desc: "Tank lots, the capacity map, and the Summary 1 handoff.",
    },
    masters: {
      crumb: "Masters",
      title: "Masters",
      desc: "Vessel capacities, input norms, and cone weights.",
    },
    settings: {
      crumb: "Settings",
      title: "Session",
      desc: "Load a worked example, reset the session, or run the weaving checks.",
    },
  };

  const state = {
    view: "stage3",
    orders: [],
    masters: cloneMasters(seedData),
    overrides: {},
    vesselOverrides: {},
    selectedId: null,
    plan: null,
    history: [],
    editingId: null,
    linesMode: "workspace",
    heatSelection: null,
    healthExpanded: false,
    autoPlanMode: false,
    vesselTab: "ai",
    mastersTab: "m1",
    rules: window.AuroCommitment ? window.AuroCommitment.defaultRules() : {},
    commitOrder: null,
    chain: null,
    constraints: null,
    weaveOrders: [],
  };

  let toastTimer = null;

  function cloneOrders(orders) {
    return JSON.parse(JSON.stringify(orders));
  }

  function snapshot() {
    return {
      orders: cloneOrders(state.orders),
      masters: cloneMasters(state.masters),
      overrides: { ...state.overrides },
      vesselOverrides: { ...state.vesselOverrides },
      autoPlanMode: state.autoPlanMode,
    };
  }

  function pushHistory() {
    state.history.push(snapshot());
    if (state.history.length > 40) state.history.shift();
  }

  function undo() {
    const prev = state.history.pop();
    if (!prev) {
      toast("Nothing to undo");
      return;
    }
    state.orders = prev.orders;
    state.masters = prev.masters || cloneMasters(seedData);
    state.overrides = prev.overrides;
    state.vesselOverrides = prev.vesselOverrides;
    state.autoPlanMode = !!prev.autoPlanMode;
    persist();
    replan();
    toast("Undone");
  }

  function planData() {
    return {
      ...seedData,
      master1: state.masters.master1,
      master2: state.masters.master2,
      master3: state.masters.master3,
    };
  }

  function persist() {
    try {
      localStorage.setItem(
        STORAGE_KEY,
        JSON.stringify({
          orders: state.orders,
          masters: state.masters,
          overrides: state.overrides,
          vesselOverrides: state.vesselOverrides,
          selectedId: state.selectedId,
          autoPlanMode: state.autoPlanMode,
          rules: state.rules,
          commitOrder: state.commitOrder,
        })
      );
    } catch (_) {
      /* ignore quota */
    }
  }

  function loadSession() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return false;
      const saved = JSON.parse(raw);
      if (saved.masters?.master1 && saved.masters?.master2 && saved.masters?.master3) {
        state.masters = {
          master1: saved.masters.master1,
          master2: saved.masters.master2,
          master3: saved.masters.master3,
        };
      }
      if (!Array.isArray(saved.orders) || !saved.orders.length) {
        return !!(saved.masters?.master1);
      }
      state.orders = saved.orders;
      state.overrides = saved.overrides || {};
      state.vesselOverrides = saved.vesselOverrides || {};
      state.selectedId = saved.selectedId || state.orders[0]?.id || null;
      state.autoPlanMode = !!saved.autoPlanMode;
      if (saved.rules) state.rules = window.AuroCommitment.defaultRules(saved.rules);
      if (saved.commitOrder) state.commitOrder = saved.commitOrder;
      return true;
    } catch (_) {
      return false;
    }
  }

  function seedDemo(opts = {}) {
    state.orders = cloneOrders(seedData.orders);
    state.overrides = {};
    state.vesselOverrides = {};
    state.selectedId = state.orders[0]?.id || null;
    state.autoPlanMode = false;
    if (opts.resetMasters !== false) {
      state.masters = cloneMasters(seedData);
    }
  }

  function seedMultiCreel(opts = {}) {
    const pack = window.AURO_MULTI_CREEL;
    state.orders = cloneOrders(pack.orders);
    state.overrides = {};
    state.vesselOverrides = {};
    state.selectedId = state.orders[0]?.id || null;
    state.autoPlanMode = true;
    if (opts.resetMasters !== false) {
      state.masters = cloneMasters(seedData);
    }
  }

  function resetMastersToSeed() {
    const ok = window.confirm("Reset Master1 / Master2 / Master3 to seed values? Your edited masters will be lost.");
    if (!ok) return;
    pushHistory();
    state.masters = cloneMasters(seedData);
    persist();
    replan();
    toast("Masters reset to seed");
  }

  function toast(msg) {
    const el = document.getElementById("toast");
    el.textContent = msg;
    el.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      el.hidden = true;
    }, 2400);
  }

  function deriveMixing(productCode) {
    if (!productCode) return "";
    const parts = String(productCode).split("-").filter(Boolean);
    let core = parts;
    const huydIdx = parts.findIndex((p) => /^HUYD/i.test(p));
    if (huydIdx >= 0 && parts.length > huydIdx + 2) {
      core = parts.slice(0, huydIdx + 2);
    } else if (parts.length > 1) {
      core = parts.slice(0, -1);
    }
    return core.join("").replace(/\s+/g, "");
  }

  function nextLineId() {
    return `line-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
  }

  function blankLineDefaults() {
    const sample = state.orders[0] || seedData.orders[0] || {};
    return {
      fabricSO: sample.fabricSO || "",
      fabricSOLine: sample.fabricSOLine || "100",
      saleOrderNo: sample.saleOrderNo || "",
      lineNo: String((state.orders.length + 1) * 10),
      productCode: "",
      mixing: "",
      warpWeft: "WEFT",
      orderQty: "",
      labRef: "",
      reqDate: sample.reqDate || new Date().toISOString().slice(0, 10),
      noOfCreels: 1,
      customer: sample.customer || "",
      segment: sample.segment || "BN",
      normPct: "",
      coneWeight: "",
    };
  }

  function setView(view) {
    if (!VIEWS[view]) view = "stage3";
    state.view = view;
    document.querySelectorAll(".view").forEach((el) => {
      el.hidden = el.dataset.view !== view;
    });
    document.querySelectorAll(".nav-btn[data-view]").forEach((btn) => {
      btn.setAttribute("aria-selected", btn.dataset.view === view ? "true" : "false");
    });
    const meta = VIEWS[view] || VIEWS.stage3;
    document.getElementById("view-crumb").textContent = meta.crumb;
    document.getElementById("view-title").textContent = meta.title;
    document.getElementById("view-desc").textContent = meta.desc;
    syncChrome(view);
  }

  function syncChrome(view) {
    const dyeing = view === "stage2" || view === "vessels";
    const chips = document.getElementById("chips-bar");
    if (chips) chips.hidden = !dyeing;
    const show = (id, on) => {
      const el = document.getElementById(id);
      if (el) el.hidden = !on;
    };
    show("btn-new-line", view === "stage2");
    show("btn-auto-plan", dyeing);
    show("btn-plan", dyeing);
    show("btn-copy-plan", view === "vessels");
    show("btn-plan-order", view === "stage3" || view === "stage1" || view === "stage2");
  }

  function setLinesMode(mode) {
    state.linesMode = mode === "all" ? "all" : "workspace";
    document.getElementById("lines-workspace-wrap").hidden = state.linesMode !== "workspace";
    document.getElementById("lines-all-wrap").hidden = state.linesMode !== "all";
    document.querySelectorAll("[data-lines-mode]").forEach((btn) => {
      btn.setAttribute("aria-selected", btn.dataset.linesMode === state.linesMode ? "true" : "false");
    });
  }

  function replan() {
    const opts = state.autoPlanMode ? { autoPlan: true, optimizeFill: true } : {};
    state.plan = plan(state.orders, planData(), state.overrides, state.vesselOverrides, opts);
    if (state.heatSelection) {
      const still = lotsForHeatCell(
        state.plan.groups,
        state.heatSelection.category,
        state.heatSelection.date
      );
      if (!still.length) state.heatSelection = null;
    }
    renderAll();
  }

  function setVesselTab(tab) {
    const id = ["ai", "lots", "capacity", "summary"].includes(tab) ? tab : "ai";
    state.vesselTab = id;
    document.querySelectorAll("[data-vessel-tab]").forEach((btn) => {
      const on = btn.dataset.vesselTab === id;
      btn.setAttribute("aria-selected", on ? "true" : "false");
    });
    document.querySelectorAll("[data-vessel-pane]").forEach((pane) => {
      const on = pane.dataset.vesselPane === id;
      pane.hidden = !on;
    });
    const panes = document.querySelector("#view-vessels .vessel-panes");
    if (panes) panes.scrollTop = 0;
  }

  function setMastersTab(tab) {
    const id = ["m1", "m2", "m3", "rules"].includes(tab) ? tab : "m1";
    state.mastersTab = id;
    document.querySelectorAll("[data-masters-tab]").forEach((btn) => {
      const on = btn.dataset.mastersTab === id;
      btn.setAttribute("aria-selected", on ? "true" : "false");
    });
    document.querySelectorAll("[data-masters-pane]").forEach((pane) => {
      const on = pane.dataset.mastersPane === id;
      pane.hidden = !on;
    });
    const panes = document.querySelector("#view-masters .masters-panes");
    if (panes) panes.scrollTop = 0;
  }

  function autoPlan() {
    pushHistory();
    state.vesselOverrides = {};
    state.autoPlanMode = true;
    persist();
    replan();
    const lots = (state.plan?.groups || []).reduce((s, g) => s + (g.vessel != null ? g.lotCount || 1 : 0), 0);
    toast(`AI inference complete — ${lots} lot${lots === 1 ? "" : "s"} packed`);
    setView("vessels");
    setVesselTab("ai");
  }

  function csvPayload() {
    return summaryToCsv(state.plan?.summary || [], state.plan?.groups || []);
  }

  function updateCsvButtons() {
    const has = (state.plan?.summary || []).length > 0;
    ["btn-copy-plan", "btn-copy-csv", "btn-download-csv"].forEach((id) => {
      const el = document.getElementById(id);
      if (el) el.disabled = !has;
    });
  }

  async function copyVesselPlan() {
    const csv = csvPayload();
    if (!csv || !(state.plan?.summary || []).length) {
      toast("No vessel plan to copy");
      return;
    }
    try {
      await navigator.clipboard.writeText(csv);
      toast("Summary 1 CSV copied");
    } catch (_) {
      const ta = document.createElement("textarea");
      ta.value = csv;
      document.body.appendChild(ta);
      ta.select();
      document.execCommand("copy");
      ta.remove();
      toast("Summary 1 CSV copied");
    }
  }

  function downloadVesselPlan() {
    const csv = csvPayload();
    if (!csv || !(state.plan?.summary || []).length) {
      toast("No vessel plan to download");
      return;
    }
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `auro-summary1-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
    toast("Summary 1 CSV downloaded");
  }

  /* —— Render —— */
  function renderAll() {
    renderHealth();
    renderCapWarn();
    renderEmptyCta();
    renderChips();
    renderLinesTable();
    renderOrdersFull();
    renderKpis();
    renderClubs();
    renderAiPlan();
    renderVessels();
    renderHeat();
    renderLotPanel();
    renderSummary();
    renderMasters();
    renderRules();
    renderChain();
    renderOrderIdentity();
    renderSessionHint();
    updateCsvButtons();
    setLinesMode(state.linesMode);
  }

  function renderEmptyCta() {
    const el = document.getElementById("empty-cta");
    if (!el) return;
    el.hidden = state.orders.length > 0;
  }

  function renderCapWarn() {
    const el = document.getElementById("cap-warn");
    if (!el) return;
    const warns = state.plan?.capacityWarns || [];
    if (!warns.length) {
      el.hidden = true;
      el.textContent = "";
      return;
    }
    el.hidden = false;
    el.innerHTML = `<strong>Capacity warning</strong> — ${warns.map((w) => esc(w.message)).join(" · ")}`;
  }

  function renderHealth() {
    const el = document.getElementById("health-strip");
    if (!el) return;
    const lines = state.plan?.lines || [];
    if (!lines.length) {
      el.className = "health-strip";
      el.innerHTML = `<div class="health-row"><div class="health-metric"><span class="label">Master join</span><span class="value">—</span></div><span class="hint">Add a line, then pack vessels.</span></div>`;
      return;
    }
    const cov = joinCoverage(lines);
    const level = cov.pct >= 95 ? "ok" : cov.pct >= 70 ? "warn" : "bad";
    el.className = `health-strip ${level}`;
    const unmatched = cov.unmatchedMixings;
    const open = state.healthExpanded ? " open" : "";
    const details =
      unmatched.length || cov.untrusted.length
        ? `<details${open} id="health-details">
            <summary>${unmatched.length} unmatched Mixing code${unmatched.length === 1 ? "" : "s"} · ${cov.untrusted.length} line${cov.untrusted.length === 1 ? "" : "s"} need attention</summary>
            <ul>
              ${unmatched
                .map((m) => {
                  const miss = [
                    m.missingMaster2 ? "not in Master2" : null,
                    m.missingMaster3 ? "not in Master3" : null,
                  ]
                    .filter(Boolean)
                    .join(", ");
                  return `<li><span class="hint-u" translate="no">${esc(m.mixing)}</span> — ${esc(miss)}. Check trailing <span class="hint-u">U</span> drift on Mixing vs article key. Lines: ${esc(m.lineNos.join(", "))}</li>`;
                })
                .join("")}
              ${cov.untrusted
                .filter((u) => u.joinOk === false)
                .map(
                  (u) =>
                    `<li class="bad-line">L${esc(u.lineNo)} blocked — set norm/cone override before lot is trusted${u.reason ? ` (${esc(u.reason)})` : ""}.</li>`
                )
                .join("")}
            </ul>
          </details>`
        : `<p class="hint" style="margin:6px 0 0">All lines join Master2 + Master3.</p>`;

    el.innerHTML = `
      <div class="health-row">
        <div class="health-metric">
          <span class="label">Master join coverage</span>
          <span class="value">${fmt(cov.pct, 1)}%</span>
        </div>
        <div class="health-metric">
          <span class="label">With Master2 + Master3</span>
          <span class="value">${cov.withBoth}/${cov.total}</span>
        </div>
        <div class="health-metric">
          <span class="label">Unmatched Mixing</span>
          <span class="value">${unmatched.length}</span>
        </div>
        ${level !== "ok" ? '<span class="tag warn">Override norm/cone on flagged rows</span>' : '<span class="tag ok">Ready</span>'}
      </div>
      ${details}`;

    const det = el.querySelector("#health-details");
    det?.addEventListener("toggle", () => {
      state.healthExpanded = det.open;
    });
  }

  function renderChips() {
    const bar = document.getElementById("chips-bar");
    if (!state.orders.length) {
      bar.innerHTML = `<div class="empty" style="padding:10px 14px;width:100%"><strong>No lines yet</strong> Add a line or load a worked example.</div>`;
      return;
    }

    // Group by Fabric SO · Dyeing SO
    const groups = new Map();
    for (const o of state.orders) {
      const key = `${o.fabricSO}||${o.saleOrderNo}`;
      if (!groups.has(key)) {
        groups.set(key, {
          fabricSO: o.fabricSO,
          saleOrderNo: o.saleOrderNo,
          lines: [],
          qty: 0,
          joinFail: false,
        });
      }
      const g = groups.get(key);
      g.lines.push(o);
      g.qty += Number(o.orderQty) || 0;
      const line = state.plan?.lines?.find((l) => l.id === o.id);
      if (line && (!line.joinOk || line.masterMissing)) g.joinFail = true;
    }

    bar.innerHTML = [...groups.values()]
      .map((g) => {
        const ids = g.lines.map((l) => l.id);
        const sel = ids.includes(state.selectedId) ? ' aria-selected="true"' : "";
        const warn = g.joinFail ? '<span class="tag bad">join</span>' : "";
        const shortFab = shortId(g.fabricSO);
        const shortDye = shortId(g.saleOrderNo);
        return `<button type="button" class="chip" data-ids="${esc(ids.join(","))}"${sel}>
          <span class="chip-group">
            <span class="chip-so" title="${esc(g.fabricSO)} / ${esc(g.saleOrderNo)}">${esc(shortFab)}</span>
            <span class="chip-meta">${esc(shortDye)}</span>
            <span class="chip-meta">${g.lines.length} line${g.lines.length === 1 ? "" : "s"}, ${fmt(g.qty)} kg</span>
          </span>
          ${warn}
        </button>`;
      })
      .join("");

    bar.querySelectorAll(".chip").forEach((btn) => {
      btn.addEventListener("click", () => {
        const ids = (btn.dataset.ids || "").split(",").filter(Boolean);
        state.selectedId = ids[0] || null;
        persist();
        renderAll();
        setView("stage2");
      });
    });
  }

  function shortId(s) {
    const t = String(s || "");
    if (t.length <= 18) return t;
    return t.slice(0, 8) + "…" + t.slice(-6);
  }

  function shortShade(o) {
    return (o.labRef || o.shade || o.productCode || "").slice(0, 28);
  }

  function formatDate(iso) {
    if (!iso) return "—";
    const d = new Date(iso + "T00:00:00");
    if (Number.isNaN(d.getTime())) return iso;
    return dateFmt.format(d);
  }

  function formatDateShort(iso) {
    if (!iso) return "";
    const d = new Date(iso + "T00:00:00");
    if (Number.isNaN(d.getTime())) return iso.slice(5);
    return new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric" }).format(d);
  }

  function renderLinesTable() {
    const tbody = document.querySelector("#tbl-lines tbody");
    if (!state.orders.length) {
      tbody.innerHTML = `<tr><td colspan="14"><div class="empty"><strong>No dyeing lines</strong>Add a line, then pack vessels.</div></td></tr>`;
      return;
    }
    const byId = new Map((state.plan?.lines || []).map((l) => [l.id, l]));
    tbody.innerHTML = state.orders
      .map((o) => {
        const L = byId.get(o.id) || o;
        const ov = state.overrides[o.id] || {};
        const normVal = ov.normPct != null && ov.normPct !== "" ? ov.normPct : L.normPct ?? "";
        const coneVal =
          ov.coneWeight != null && ov.coneWeight !== "" ? ov.coneWeight : L.coneWeightEffective ?? L.coneWeight ?? "";
        const sel = o.id === state.selectedId ? " selected" : "";
        const joinFail = L.joinOk === false || L.masterMissing;
        const joinCls = joinFail ? " join-fail" : "";
        const badge = normSourceBadge(L.normSource);
        const join = joinFail ? '<span class="tag bad" title="Join / trust issue">!</span>' : "";
        return `<tr class="${sel}${joinCls}" data-id="${esc(o.id)}">
          <td class="mono truncate" title="${esc(o.fabricSO)}">${esc(shortId(o.fabricSO))}</td>
          <td class="mono truncate" title="${esc(o.saleOrderNo)}">${esc(shortId(o.saleOrderNo))}</td>
          <td class="mono">L${esc(o.lineNo)} ${join}</td>
          <td class="mono truncate" translate="no" title="${esc(o.productCode)}">${esc(o.productCode)}</td>
          <td class="mono truncate" translate="no" title="${esc(o.mixing)}">${esc(o.mixing)}</td>
          <td>${esc(o.warpWeft)}</td>
          <td class="mono">${fmt(o.orderQty)}</td>
          <td class="mono">${esc(o.noOfCreels ?? 1)}</td>
          <td>
            <div class="norm-cell">
              <input class="cell norm" type="number" step="any" value="${esc(normVal)}" aria-label="Norm percent L${esc(o.lineNo)}">
              <span class="tag norm-${esc(badge)}">${esc(badge)}</span>
            </div>
          </td>
          <td><input class="cell cone" type="number" step="any" value="${esc(coneVal)}" aria-label="Cone kg L${esc(o.lineNo)}"></td>
          <td class="mono">${L.inputQty != null ? fmt(L.inputQty, 3) : "—"}</td>
          <td class="truncate" title="${esc(o.labRef || "")}">${esc(shortShade(o))}</td>
          <td class="mono" title="${esc(o.reqDate || "")}">${esc(formatDateShort(o.reqDate))}</td>
          <td>
            <button type="button" class="btn sm ghost edit" aria-label="Edit line ${esc(o.lineNo)}">Edit</button>
            <button type="button" class="btn sm ghost danger del" aria-label="Delete line ${esc(o.lineNo)}">Del</button>
          </td>
        </tr>`;
      })
      .join("");

    tbody.querySelectorAll("tr").forEach((tr) => {
      const id = tr.dataset.id;
      tr.addEventListener("click", (e) => {
        if (e.target.closest("button, input")) return;
        state.selectedId = id;
        persist();
        renderChips();
        tbody.querySelectorAll("tr").forEach((r) => r.classList.toggle("selected", r.dataset.id === id));
      });
      const norm = tr.querySelector(".norm");
      const cone = tr.querySelector(".cone");
      norm?.addEventListener("change", () => {
        pushHistory();
        state.overrides[id] = { ...state.overrides[id], normPct: norm.value };
        persist();
        replan();
      });
      cone?.addEventListener("change", () => {
        pushHistory();
        state.overrides[id] = { ...state.overrides[id], coneWeight: cone.value };
        persist();
        replan();
      });
      tr.querySelector(".edit")?.addEventListener("click", (e) => {
        e.stopPropagation();
        openLineDialog(id);
      });
      tr.querySelector(".del")?.addEventListener("click", (e) => {
        e.stopPropagation();
        deleteLine(id);
      });
    });
  }

  function renderOrdersFull() {
    const tbody = document.querySelector("#tbl-orders-full tbody");
    if (!tbody) return;
    if (!state.orders.length) {
      tbody.innerHTML = `<tr><td colspan="11"><div class="empty"><strong>Empty order set</strong>Add a line, then pack vessels.</div></td></tr>`;
      return;
    }
    tbody.innerHTML = state.orders
      .map((o) => {
        const sel = o.id === state.selectedId ? " selected" : "";
        return `<tr class="${sel}" data-id="${esc(o.id)}">
          <td class="mono truncate" title="${esc(o.fabricSO)}">${esc(o.fabricSO)}</td>
          <td class="mono truncate" title="${esc(o.saleOrderNo)}">${esc(o.saleOrderNo)}</td>
          <td class="mono">${esc(o.lineNo)}</td>
          <td class="mono truncate" translate="no" title="${esc(o.productCode)}">${esc(o.productCode)}</td>
          <td class="mono truncate" translate="no" title="${esc(o.mixing)}">${esc(o.mixing)}</td>
          <td>${esc(o.warpWeft)}</td>
          <td class="mono">${fmt(o.orderQty)}</td>
          <td class="truncate">${esc(o.labRef || "")}</td>
          <td class="mono" title="${esc(o.reqDate || "")}">${esc(formatDate(o.reqDate))}</td>
          <td>${esc(o.noOfCreels ?? 1)}</td>
          <td>
            <button type="button" class="btn sm ghost edit" aria-label="Edit line ${esc(o.lineNo)}">Edit</button>
            <button type="button" class="btn sm ghost danger del" aria-label="Delete line ${esc(o.lineNo)}">Del</button>
          </td>
        </tr>`;
      })
      .join("");
    tbody.querySelectorAll("tr").forEach((tr) => {
      const id = tr.dataset.id;
      tr.querySelector(".edit")?.addEventListener("click", () => openLineDialog(id));
      tr.querySelector(".del")?.addEventListener("click", () => deleteLine(id));
      tr.addEventListener("click", (e) => {
        if (e.target.closest("button")) return;
        state.selectedId = id;
        persist();
        renderAll();
      });
    });
  }

  function renderKpis() {
    const el = document.getElementById("kpi-strip");
    if (!el) return;
    const g = state.plan?.groups || [];
    const lots = g.reduce((s, x) => s + (x.vessel != null ? x.lotCount || 1 : 0), 0);
    const fills = g.filter((x) => x.fillRatio != null).map((x) => x.fillRatio);
    const avg = fills.length ? (fills.reduce((a, b) => a + b, 0) / fills.length) * 100 : 0;
    const under = g.filter((x) => x.underload).length;
    const clubbed = g.filter((x) => x.clubbed).length;
    const bad = g.filter((x) => !x.vesselOk).length;
    el.innerHTML = `
      <div class="kpi"><div class="k">Vessel lots</div><div class="v">${lots}</div></div>
      <div class="kpi"><div class="k">Avg fill</div><div class="v">${fills.length ? Math.round(avg) + "%" : "—"}</div></div>
      <div class="kpi"><div class="k">Underload</div><div class="v ${under ? "warn" : ""}">${under}</div></div>
      <div class="kpi"><div class="k">Clubbed</div><div class="v">${clubbed}</div></div>
      <div class="kpi"><div class="k">Unassigned</div><div class="v ${bad ? "bad" : ""}">${bad}</div></div>`;
  }

  function renderAiPlan() {
    const body = document.getElementById("ai-plan-body");
    const modeTag = document.getElementById("pack-mode-tag");
    if (modeTag) {
      modeTag.textContent = state.autoPlanMode ? "Packed" : "Classic";
      modeTag.className = state.autoPlanMode ? "tag ok" : "tag";
    }
    if (!body) return;
    const groups = state.plan?.groups || [];
    if (!groups.length) {
      body.innerHTML = `<div class="empty"><strong>No vessel pack yet</strong>Plan the order, or pack vessels from Yarn dyeing.</div>`;
      return;
    }
    const lots = groups.reduce((s, x) => s + (x.vessel != null ? x.lotCount || 1 : 0), 0);
    const fills = groups.filter((x) => x.fillRatio != null).map((x) => x.fillRatio);
    const avg = fills.length ? Math.round((fills.reduce((a, b) => a + b, 0) / fills.length) * 100) : null;
    const under = groups.filter((x) => x.underload).length;
    const suggest = groups.filter((x) => x.suggest != null).length;
    const bad = groups.filter((x) => !x.vesselOk).length;
    const modeLabel = state.autoPlanMode ? "Packed" : "Classic";
    const cards = groups
      .map((g) => {
        const key = groupKey(g);
        const pct = g.fillRatio != null ? Math.min(g.fillRatio * 100, 100) : 0;
        const cls = !g.vesselOk ? "bad" : g.underload ? "under" : "";
        const shades = allShades(g).join(" · ") || "—";
        const status = !g.vesselOk
          ? `<span class="tag bad">Blocked</span>`
          : g.underload
            ? `<span class="tag warn">Low fill</span>`
            : `<span class="tag ok">Accepted</span>`;
        const suggestBtn =
          g.suggest != null
            ? `<button type="button" class="btn sm suggest ai-apply-suggest" data-key="${esc(key)}" data-suggest="${esc(g.suggest)}">Accept V${esc(g.suggest)}</button>`
            : "";
        return `<article class="ai-card ${cls}" data-key="${esc(key)}">
          <div>
            <h3 translate="no">${esc((g.productCode || "").slice(0, 42))}${g.clubbed ? ' <span class="tag club">Clubbed</span>' : ""}</h3>
            <p class="meta">Lines ${esc(g.lineNos.join(" + "))} · ${esc(shades)} · ${fmt(g.packages, 3)} pkg → Vessel <strong>${esc(g.vessel ?? "—")}</strong>${lotMeta(g)}</p>
            ${workbookNote(g)}
          </div>
          <div class="ai-actions">${status}${suggestBtn}<button type="button" class="btn sm ghost ai-open-lots">Inspect</button></div>
          <div class="fill-bar" aria-hidden="true"><i style="width:${pct}%"></i></div>
        </article>`;
      })
      .join("");
    body.innerHTML = `
      <div class="ai-hero">
        <div class="ai-stat"><div class="k">Pack</div><div class="v ${state.autoPlanMode ? "ok" : ""}">${esc(modeLabel)}</div></div>
        <div class="ai-stat"><div class="k">Dyeing lots</div><div class="v">${lots}</div></div>
        <div class="ai-stat"><div class="k">Avg fill</div><div class="v">${avg != null ? avg + "%" : "—"}</div></div>
        <div class="ai-stat"><div class="k">Review queue</div><div class="v ${under + bad + suggest ? "warn" : "ok"}">${under + bad + suggest}</div></div>
      </div>
      <p class="hint" style="margin:0">${suggest} alternate tank${suggest === 1 ? "" : "s"}, ${under} underload${under === 1 ? "" : "s"}, ${bad} blocked.</p>
      <div class="ai-queue">${cards}</div>`;
    body.querySelectorAll(".ai-open-lots").forEach((btn) => {
      btn.addEventListener("click", () => setVesselTab("lots"));
    });
    body.querySelectorAll(".ai-apply-suggest").forEach((btn) => {
      btn.addEventListener("click", () => {
        const key = btn.dataset.key;
        const cap = Number(btn.dataset.suggest);
        if (!key || !cap) return;
        pushHistory();
        state.vesselOverrides[key] = cap;
        persist();
        replan();
        toast(`Applied suggested vessel ${cap}`);
      });
    });
  }

  function vesselOptions(selected) {
    const caps = bookableCapacities(state.masters.master1);
    return caps
      .map(
        (c) =>
          `<option value="${c.capacity}" ${Number(selected) === c.capacity ? "selected" : ""}>${c.capacity} (${esc(c.category)} · bookable ${c.capacity})</option>`
      )
      .join("");
  }

  function allShades(g) {
    return [...new Set(g.lines.map((l) => l.labRef || l.shade || "").filter(Boolean))];
  }

  function lotMeta(g) {
    if (!(g.creelCount > 1)) return "";
    const lots = g.lotCount || 1;
    return ` · ${esc(g.lotDetails || "")} · ${lots} lot${lots === 1 ? "" : "s"} · ${esc(g.creelsPerLot)} creel${g.creelsPerLot === 1 ? "" : "s"} each`;
  }

  function workbookNote(g) {
    const wb = g.workbook;
    if (!wb) return "";
    const vesselOk = Number(g.vessel) === Number(wb.vessel);
    const lotsOk = Number(g.lotCount || 1) === Number(wb.lots);
    const pkgOk = Math.abs(Math.round(g.packages) - Number(wb.packages)) <= 1;
    if (!wb.infeasible && vesselOk && lotsOk && pkgOk) {
      return `<div class="wb-note match">Workbook ${esc(wb.detail)} on V${esc(wb.vessel)} — matches.</div>`;
    }
    if (wb.infeasible) {
      return `<div class="wb-note fix">Workbook ${esc(wb.detail)} on V${esc(wb.vessel)} does not fit (${esc(wb.packages)} pkg &gt; ${esc(wb.vessel)}). Model books ${esc(g.lotDetails)} on V${esc(g.vessel)}.</div>`;
    }
    return `<div class="wb-note fix">Workbook ${esc(wb.detail)} on V${esc(wb.vessel)}. Model books ${esc(g.lotDetails)} on V${esc(g.vessel)}.</div>`;
  }

  function renderVessels() {
    const grid = document.getElementById("vessel-grid");
    const groups = state.plan?.groups || [];
    const modeTag = document.getElementById("pack-mode-tag");
    if (modeTag) {
      modeTag.textContent = state.autoPlanMode ? "Packed" : "Classic";
      modeTag.className = state.autoPlanMode ? "tag ok" : "tag";
    }
    if (!groups.length) {
      grid.innerHTML = `<div class="empty"><strong>No vessel plan yet</strong>Pack vessels from Yarn dyeing.</div>`;
      return;
    }
    grid.innerHTML = groups
      .map((g) => {
        const key = groupKey(g);
        const pct = g.fillRatio != null ? Math.min(g.fillRatio * 100, 100) : 0;
        const over = g.fillRatio != null && g.fillRatio > 1;
        const cls = !g.vesselOk ? "bad" : g.underload ? "under" : "";
        const minTop = (1 - 0.65) * 100;
        const shades = allShades(g);
        const parts = g.lines
          .map((l) => {
            const qty = g.creelCount > 1 ? l.orderQty / g.creelCount : l.orderQty;
            return g.creelCount > 1 ? `L${l.lineNo} ${fmt(qty)}kg/creel` : `L${l.lineNo} ${fmt(qty)}kg`;
          })
          .join(" · ");
        const suggestBtn =
          g.suggest != null
            ? `<button type="button" class="btn sm suggest apply-suggest">Apply Suggested Smaller Vessel · V${esc(g.suggest)}</button>`
            : "";
        const catNote = g.vesselCategory
          ? `<div class="cap-note">Category ${esc(g.vesselCategory)} · bookable ${esc(g.vessel)}</div>`
          : "";
        return `<article class="vessel-card ${cls}" data-key="${esc(key)}">
          <div class="vc-top">
            <div>
              <div class="vc-title">${g.clubbed ? "Clubbed lot" : "Single lot"} · V${g.vessel ?? "—"}${g.lotCount > 1 ? ` · ${g.lotCount} lots` : ""}${g.lotIndex != null && g.lotIndex > 1 ? ` · part ${g.lotIndex}` : ""}</div>
              <div class="vc-sub">${esc(g.warpWeft)} · ${esc(formatDate(g.reqDate))}</div>
              <div class="shades" title="${esc(shades.join(" | "))}">${esc(shades.join(" · ") || "—")}</div>
            </div>
            ${g.underload ? '<span class="tag warn">Underload</span>' : ""}
            ${g.splitForCapacity ? '<span class="tag warn">Split</span>' : ""}
            ${g.vesselManual ? '<span class="tag">Manual</span>' : ""}
            ${!g.vesselOk ? '<span class="tag bad">Issue</span>' : ""}
          </div>
          <div class="tank">
            <div class="tank-fill ${over ? "over" : ""}" style="height:${pct}%"></div>
            <div class="tank-min" style="top:${minTop}%"></div>
            <div class="tank-label">${g.fillRatio != null ? Math.round(g.fillRatio * 100) + "%" : "—"}</div>
          </div>
          <div class="club-meta">
            <span><strong>${fmt(g.packages, 2)}</strong> pkg</span>
            <span>cone ${fmt(g.coneWeight, 2)} kg</span>
            ${g.creelCount > 1 ? `<span>${esc(g.creelsPerLot)} of ${esc(g.creelCount)} creels</span>` : ""}
          </div>
          ${g.lotDetails ? `<div class="lot-detail">${esc(g.lotDetails)}</div>` : ""}
          ${workbookNote(g)}
          ${catNote}
          <select class="vessel-select" aria-label="Vessel capacity" ${g.packages == null ? "disabled" : ""}>
            ${vesselOptions(g.vessel)}
          </select>
          ${suggestBtn}
          <div class="parts">${esc(parts)}</div>
        </article>`;
      })
      .join("");

    grid.querySelectorAll(".vessel-card").forEach((card) => {
      const key = card.dataset.key;
      card.querySelector(".vessel-select")?.addEventListener("change", (e) => {
        pushHistory();
        state.vesselOverrides[key] = e.target.value;
        persist();
        replan();
        toast(`Vessel set to ${e.target.value}`);
      });
      card.querySelector(".apply-suggest")?.addEventListener("click", () => {
        const g = groups.find((x) => groupKey(x) === key);
        if (!g || g.suggest == null) return;
        pushHistory();
        state.vesselOverrides[key] = String(g.suggest);
        persist();
        replan();
        toast(`Applied suggested vessel V${g.suggest}`);
      });
    });
  }

  function clubReason(g) {
    if (!g.clubbed) {
      return "Single line — no clubbing (unique Product Code in this SO scope).";
    }
    if (g.tier === "cross-fabric") {
      return "Same Product Code · cross-fabric SO (shared dyed-yarn requirement date).";
    }
    return "Same Product Code · within dyeing SO + fabric SO.";
  }

  function renderClubs() {
    const list = document.getElementById("club-list");
    const groups = state.plan?.groups || [];
    if (!groups.length) {
      list.innerHTML = `<div class="empty">Clubbing appears after lines are planned.</div>`;
      return;
    }
    list.innerHTML = groups
      .map((g) => {
        const members = g.lines
          .map((l) => {
            const shade = l.labRef || l.shade || "—";
            return `<li>
              <span>L${esc(l.lineNo)} · ${esc(shade)}</span>
              <span class="mono">${l.inputQty != null ? fmt(l.inputQty, 3) : "—"} kg</span>
            </li>`;
          })
          .join("");
        const parts = g.lines
          .map((l) => (l.inputQty != null ? fmt(l.inputQty, 3) : "?"))
          .join(" + ");
        const creelLine =
          g.creelCount > 1
            ? `Per creel ${fmt(g.perCreelPackages, 3)} pkg · club ${g.creelsPerLot} creel${g.creelsPerLot === 1 ? "" : "s"} → ${fmt(g.packages, 3)} pkg`
            : "";
        const formula =
          g.packages != null
            ? `(${parts}) ÷ ${fmt(g.coneWeight, 3)} = ${fmt(g.fullPackages != null ? g.fullPackages : g.packages, 3)} packages${creelLine ? `\n${creelLine}` : ""}`
            : "Packages unavailable — fix join / cone first.";
        return `<div class="club-card">
          <header>
            <span class="pc" translate="no">${esc(g.productCode)}</span>
            ${g.clubbed ? '<span class="tag club">Clubbed</span>' : '<span class="tag">Solo</span>'}
          </header>
          <div class="club-reason">${esc(clubReason(g))}</div>
          <ul class="club-members">${members}</ul>
          <div class="club-formula">${esc(formula)}${g.lotDetails ? `\n${esc(g.lotDetails)}` : ""}</div>
          ${workbookNote(g)}
          <div class="club-meta">
            <span>Vessel ${g.vessel ?? "—"}</span>
            <span>${g.lotCount > 1 ? `${g.lotCount} lots` : "1 lot"}</span>
            <span>${esc(formatDate(g.reqDate))}</span>
          </div>
        </div>`;
      })
      .join("");
  }

  function renderHeat() {
    const wrap = document.getElementById("heat-wrap");
    const layout = wrap.closest(".heat-layout");
    const heat = state.plan?.heat;
    if (!heat || !heat.dates.length) {
      wrap.innerHTML = `<div class="empty">Capacity grid fills when lots have requirement dates.</div>`;
      layout?.classList.toggle("has-panel", false);
      return;
    }
    const head = heat.dates.map((d) => `<th>${esc(formatDateShort(d))}</th>`).join("");
    const sel = state.heatSelection;
    const rows = heat.rows
      .filter((r) => heat.dates.some((d) => (r.cells[d]?.booked || 0) > 0) || r.weaving > 0)
      .map((r) => {
        const cells = heat.dates
          .map((d) => {
            const c = r.cells[d] || { booked: 0, pct: 0, cap: 0 };
            const band =
              c.pct <= 0 ? "p0" : c.pct < 40 ? "p1" : c.pct < 70 ? "p2" : c.pct < 95 ? "p3" : "p4";
            const pressed =
              sel && sel.category === r.label && sel.date === d ? ' aria-pressed="true"' : ' aria-pressed="false"';
            const label = `Lots on V${r.label} · ${formatDate(d)}: ${c.booked} booked of ${c.cap}`;
            return `<td class="cell ${band}">
              <button type="button" class="cell-btn" data-cat="${esc(r.label)}" data-date="${esc(d)}"${pressed} aria-label="${esc(label)}" title="${c.booked}/${c.cap}">
                ${c.booked ? Math.round(c.pct) + "%" : ""}
              </button>
            </td>`;
          })
          .join("");
        return `<tr><td class="row-label">${esc(r.label)}</td>${cells}</tr>`;
      })
      .join("");
    wrap.innerHTML = `<table class="heat"><thead><tr><th class="row-label">Vessel</th>${head}</tr></thead><tbody>${rows}</tbody></table>
      <p class="footnote">Provision: bookings use requirement date as input date (Rule 5). Full Rule-8 date-block editor is not in this prototype.</p>`;

    wrap.querySelectorAll(".cell-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        const category = btn.dataset.cat;
        const date = btn.dataset.date;
        if (sel && sel.category === category && sel.date === date) {
          state.heatSelection = null;
        } else {
          state.heatSelection = { category, date };
        }
        renderHeat();
        renderLotPanel();
      });
    });
  }

  function renderLotPanel() {
    const panel = document.getElementById("lot-panel");
    const layout = document.querySelector(".heat-layout");
    if (!panel || !layout) return;
    const sel = state.heatSelection;
    if (!sel) {
      panel.hidden = true;
      layout.classList.remove("has-panel");
      return;
    }
    const lots = lotsForHeatCell(state.plan?.groups || [], sel.category, sel.date);
    panel.hidden = false;
    layout.classList.add("has-panel");
    document.getElementById("lot-panel-title").textContent = `Lots on V${sel.category} · ${formatDate(sel.date)}`;
    const body = document.getElementById("lot-panel-body");
    if (!lots.length) {
      body.innerHTML = `<div class="empty" style="padding:16px"><strong>No lots</strong>This cell has no bookings.</div>`;
      return;
    }
    body.innerHTML = `<ul class="lot-list">${lots
      .map((g) => {
        const shades = allShades(g).join(" · ") || "—";
        return `<li>
          <strong>V${esc(g.vessel)}</strong> · ${fmt(g.packages, 2)} pkg${g.lotCount > 1 ? ` · ×${g.lotCount} lots` : ""} · ${g.clubbed ? "Clubbed" : "Solo"}
          <div class="mono" translate="no">${esc(g.productCode)}</div>
          <div>Lines ${esc(g.lineNos.join(" + "))}</div>
          <div>${esc(shades)}</div>
        </li>`;
      })
      .join("")}</ul>`;
  }

  function renderSummary() {
    const tbody = document.querySelector("#tbl-summary tbody");
    const panel = document.getElementById("summary-panel");
    const rows = state.plan?.summary || [];
    const groupsByKey = new Map((state.plan?.groups || []).map((g) => [groupKey(g), g]));
    panel?.classList.add("reveal");
    if (!rows.length) {
      tbody.innerHTML = `<tr><td colspan="11"><div class="empty">Summary 1 rows appear after a successful plan.</div></td></tr>`;
      return;
    }
    tbody.innerHTML = rows
      .map((r) => {
        const g = groupsByKey.get(r.groupKey);
        const shades = g ? allShades(g).join(" · ") : "";
        return `<tr>
        <td class="mono"><strong>${esc(r.dyeingVessel)}</strong> <span class="tag">${esc(r.vesselCategory || "")}</span></td>
        <td class="mono">${esc(r.lotCount || 1)}</td>
        <td class="mono">${esc(r.lotDetails || "—")}</td>
        <td class="mono">${fmt(r.packages, 3)}</td>
        <td>${r.fillPct != null ? r.fillPct + "%" : "—"}${r.underload ? ' <span class="tag warn">low</span>' : ""}</td>
        <td class="mono" title="${esc(r.inputDate || "")}">${esc(formatDate(r.inputDate))}</td>
        <td class="mono">${esc(r.lineNos)}</td>
        <td>${esc(r.clubbed)}</td>
        <td class="mono truncate" translate="no" title="${esc(r.fabricProductCode || "")}">${esc((r.fabricProductCode || "").slice(0, 24))}</td>
        <td class="truncate">${esc(r.customer || "")}</td>
        <td class="truncate" title="${esc(shades)}">${esc(shades.slice(0, 36))}</td>
      </tr>`;
      })
      .join("");
  }

  function renderMasters() {
    const m1 = document.querySelector("#tbl-m1 tbody");
    if (!m1) return;
    const rows = state.masters.master1;
    m1.innerHTML = rows
      .map((v, i) => {
        const cap = (Number(v.weaving) || 0) * (Number(v.outputDay) || 0);
        return `<tr data-idx="${i}">
          <td><input class="cell m1-label" type="text" spellcheck="false" autocomplete="off" value="${esc(v.label)}" aria-label="Vessel label"></td>
          <td><input class="cell m1-weaving" type="number" step="any" min="0" value="${esc(v.weaving)}" aria-label="Weaving count"></td>
          <td><input class="cell m1-output" type="number" step="any" min="0" value="${esc(v.outputDay)}" aria-label="Output per day"></td>
          <td class="mono m1-cap">${fmt(cap, 2)}</td>
          <td><button type="button" class="btn sm ghost danger m1-del" aria-label="Delete vessel row">Del</button></td>
        </tr>`;
      })
      .join("");

    m1.querySelectorAll("tr").forEach((tr) => {
      const recompute = () => {
        const w = Number(tr.querySelector(".m1-weaving").value) || 0;
        const o = Number(tr.querySelector(".m1-output").value) || 0;
        tr.querySelector(".m1-cap").textContent = fmt(w * o, 2);
      };
      tr.querySelector(".m1-weaving")?.addEventListener("input", recompute);
      tr.querySelector(".m1-output")?.addEventListener("input", recompute);
      tr.querySelector(".m1-del")?.addEventListener("click", () => {
        const idx = Number(tr.dataset.idx);
        pushHistory();
        state.masters.master1.splice(idx, 1);
        persist();
        replan();
        toast("Vessel row removed");
      });
    });

    const m2entries = Object.entries(state.masters.master2).sort(([a], [b]) => a.localeCompare(b));
    const m2 = document.querySelector("#tbl-m2 tbody");
    m2.innerHTML = m2entries
      .map(
        ([k, v], i) =>
          `<tr data-key="${esc(k)}" data-idx="${i}">
            <td><input class="cell m2-mixing" type="text" spellcheck="false" autocomplete="off" translate="no" value="${esc(k)}" aria-label="Mixing"></td>
            <td><input class="cell m2-warp" type="number" step="any" value="${v.warp ?? ""}" aria-label="Warp norm"></td>
            <td><input class="cell m2-weft" type="number" step="any" value="${v.weft ?? ""}" aria-label="Weft norm"></td>
            <td><input class="cell m2-both" type="number" step="any" value="${v.both ?? ""}" aria-label="Both norm"></td>
            <td><button type="button" class="btn sm ghost danger m2-del">Del</button></td>
          </tr>`
      )
      .join("");
    m2.querySelectorAll(".m2-del").forEach((btn) => {
      btn.addEventListener("click", () => {
        const key = btn.closest("tr").dataset.key;
        pushHistory();
        delete state.masters.master2[key];
        persist();
        replan();
        toast("Master2 row removed");
      });
    });

    const m3entries = Object.entries(state.masters.master3).sort(([a], [b]) => a.localeCompare(b));
    const m3 = document.querySelector("#tbl-m3 tbody");
    m3.innerHTML = m3entries
      .map(
        ([k, v]) =>
          `<tr data-key="${esc(k)}">
            <td><input class="cell m3-mixing" type="text" spellcheck="false" autocomplete="off" translate="no" value="${esc(k)}" aria-label="Mixing"></td>
            <td><input class="cell m3-cone" type="number" step="any" min="0" value="${esc(v)}" aria-label="Cone kg"></td>
            <td><button type="button" class="btn sm ghost danger m3-del">Del</button></td>
          </tr>`
      )
      .join("");
    m3.querySelectorAll(".m3-del").forEach((btn) => {
      btn.addEventListener("click", () => {
        const key = btn.closest("tr").dataset.key;
        pushHistory();
        delete state.masters.master3[key];
        persist();
        replan();
        toast("Master3 row removed");
      });
    });
  }

  function saveMaster1FromTable() {
    const tbody = document.querySelector("#tbl-m1 tbody");
    if (!tbody) return;
    pushHistory();
    const next = [];
    tbody.querySelectorAll("tr").forEach((tr) => {
      const label = tr.querySelector(".m1-label").value.trim();
      const weaving = Number(tr.querySelector(".m1-weaving").value);
      const outputDay = Number(tr.querySelector(".m1-output").value);
      if (!label) return;
      next.push(
        recomputeCapDay({
          label,
          total: weaving,
          yardage: 0,
          market: 0,
          weaving: Number.isFinite(weaving) ? weaving : 0,
          outputDay: Number.isFinite(outputDay) ? outputDay : 0,
          capDay: 0,
        })
      );
    });
    state.masters.master1 = next;
    persist();
    replan();
    toast("Master1 saved");
  }

  function saveMaster2FromTable() {
    const tbody = document.querySelector("#tbl-m2 tbody");
    if (!tbody) return;
    pushHistory();
    const next = {};
    tbody.querySelectorAll("tr").forEach((tr) => {
      const mixing = tr.querySelector(".m2-mixing").value.trim();
      if (!mixing) return;
      upsertMaster2(
        next,
        mixing,
        tr.querySelector(".m2-warp").value,
        tr.querySelector(".m2-weft").value,
        tr.querySelector(".m2-both").value
      );
    });
    state.masters.master2 = next;
    persist();
    replan();
    toast("Master2 saved");
  }

  function saveMaster3FromTable() {
    const tbody = document.querySelector("#tbl-m3 tbody");
    if (!tbody) return;
    pushHistory();
    const next = {};
    tbody.querySelectorAll("tr").forEach((tr) => {
      const mixing = tr.querySelector(".m3-mixing").value.trim();
      const cone = tr.querySelector(".m3-cone").value;
      if (!mixing) return;
      upsertMaster3(next, mixing, cone);
    });
    state.masters.master3 = next;
    persist();
    replan();
    toast("Master3 saved");
  }

  function addMaster1Row() {
    pushHistory();
    state.masters.master1.push(
      recomputeCapDay({ label: "", total: 1, yardage: 0, market: 0, weaving: 1, outputDay: 1.8, capDay: 0 })
    );
    persist();
    renderMasters();
  }

  function addMaster2Row() {
    pushHistory();
    const key = `NEW_MIXING_${Object.keys(state.masters.master2).length + 1}`;
    state.masters.master2[key] = { warp: 2, weft: 2, both: 2 };
    persist();
    renderMasters();
  }

  function addMaster3Row() {
    pushHistory();
    const key = `NEW_MIXING_${Object.keys(state.masters.master3).length + 1}`;
    state.masters.master3[key] = 1.2;
    persist();
    renderMasters();
  }

  function renderSessionHint() {
    const el = document.getElementById("session-hint");
    if (!el) return;
    const m1n = state.masters.master1.length;
    const m2n = Object.keys(state.masters.master2).length;
    const m3n = Object.keys(state.masters.master3).length;
    el.textContent = `${state.orders.length} line(s) · M1 ${m1n} / M2 ${m2n} / M3 ${m3n} · ${STORAGE_KEY}${state.autoPlanMode ? " · auto-plan on" : ""}`;
  }

  /* —— CRUD —— */
  function deleteLine(id) {
    pushHistory();
    state.orders = state.orders.filter((o) => o.id !== id);
    delete state.overrides[id];
    if (state.selectedId === id) state.selectedId = state.orders[0]?.id || null;
    persist();
    replan();
    toast("Line removed");
  }

  function clearOrders() {
    if (!state.orders.length) return;
    const ok = window.confirm(
      `Clear all ${state.orders.length} dyeing line${state.orders.length === 1 ? "" : "s"}? You can Undo after.`
    );
    if (!ok) return;
    pushHistory();
    state.orders = [];
    state.overrides = {};
    state.vesselOverrides = {};
    state.selectedId = null;
    state.heatSelection = null;
    persist();
    replan();
    toast("All lines cleared");
  }

  function openLineDialog(editId) {
    const dlg = document.getElementById("dlg-line");
    const form = document.getElementById("form-line");
    state.editingId = editId || null;
    document.getElementById("dlg-title").textContent = editId ? "Edit dyeing line" : "New dyeing line";
    document.getElementById("dlg-save").textContent = editId ? "Save Dyeing Line" : "Save Dyeing Line";
    const defaults = editId
      ? state.orders.find((o) => o.id === editId)
      : blankLineDefaults();
    if (!defaults) return;
    const ov = editId ? state.overrides[editId] || {} : {};
    form.fabricSO.value = defaults.fabricSO || "";
    form.fabricSOLine.value = defaults.fabricSOLine || "";
    form.saleOrderNo.value = defaults.saleOrderNo || "";
    form.lineNo.value = defaults.lineNo || "";
    form.productCode.value = defaults.productCode || "";
    form.mixing.value = defaults.mixing || "";
    form.warpWeft.value = defaults.warpWeft || "WEFT";
    form.orderQty.value = defaults.orderQty ?? "";
    form.labRef.value = defaults.labRef || "";
    form.reqDate.value = defaults.reqDate || "";
    form.noOfCreels.value = defaults.noOfCreels ?? 1;
    form.customer.value = defaults.customer || "";
    form.segment.value = defaults.segment || "BN";
    form.normPct.value = ov.normPct ?? (editId ? "" : defaults.normPct || "");
    form.coneWeight.value = ov.coneWeight ?? (editId ? "" : defaults.coneWeight || "");
    updateLinePreview();
    dlg.showModal();
  }

  function updateLinePreview() {
    const form = document.getElementById("form-line");
    const box = document.getElementById("line-preview");
    const qty = Number(form.orderQty.value);
    const mixing = form.mixing.value.trim();
    const ww = form.warpWeft.value;
    let norm = form.normPct.value !== "" ? Number(form.normPct.value) : null;
    let cone = form.coneWeight.value !== "" ? Number(form.coneWeight.value) : null;
    if (norm == null || Number.isNaN(norm)) {
      const n = lookupNorm(state.masters.master2, mixing, ww);
      norm = n.ok ? n.normPct : 2;
    }
    if (cone == null || Number.isNaN(cone)) {
      const c = lookupConeWeight(state.masters.master3, mixing);
      cone = c.ok ? c.coneWeight : 1.2;
    }
    if (!qty || !cone) {
      box.hidden = true;
      return;
    }
    const inputQty = inputQuantity(qty, norm);
    const packages = inputQty / cone;
    const sel = window.AuroMasters.selectVessel(packages, state.masters.master1);
    box.hidden = false;
    box.innerHTML = `<strong>Preview</strong> — input <span class="mono">${fmt(inputQty, 3)} kg</span> · packages <span class="mono">${fmt(packages, 3)}</span> · suggested vessel <span class="mono">V${sel.vessel ?? "—"}</span> (norm ${fmt(norm, 2)}%, cone ${fmt(cone, 2)} kg)`;
  }

  function saveLineFromForm(e) {
    e.preventDefault();
    const form = document.getElementById("form-line");
    const payload = {
      fabricSO: form.fabricSO.value.trim(),
      fabricSOLine: form.fabricSOLine.value.trim(),
      saleOrderNo: form.saleOrderNo.value.trim(),
      lineNo: String(form.lineNo.value).trim(),
      productCode: form.productCode.value.trim(),
      mixing: form.mixing.value.trim(),
      warpWeft: form.warpWeft.value,
      orderQty: Number(form.orderQty.value),
      labRef: form.labRef.value.trim(),
      shade: form.labRef.value.trim(),
      reqDate: form.reqDate.value,
      noOfCreels: Number(form.noOfCreels.value) || 1,
      customer: form.customer.value.trim(),
      segment: form.segment.value.trim() || "BN",
      subSegment: form.customer.value.trim(),
      reqNo: form.saleOrderNo.value.trim(),
      weavingPO: "",
      fabricProductCode: "",
      lenPerCone: 0,
      creelwiseQty: Number(form.orderQty.value),
      source: "user",
    };

    pushHistory();
    if (state.editingId) {
      const idx = state.orders.findIndex((o) => o.id === state.editingId);
      if (idx >= 0) {
        state.orders[idx] = { ...state.orders[idx], ...payload };
      }
      const id = state.editingId;
      if (form.normPct.value !== "") {
        state.overrides[id] = { ...state.overrides[id], normPct: form.normPct.value };
      }
      if (form.coneWeight.value !== "") {
        state.overrides[id] = { ...state.overrides[id], coneWeight: form.coneWeight.value };
      }
      state.selectedId = id;
      toast("Line updated");
    } else {
      const id = nextLineId();
      const row = {
        ...payload,
        id,
        normPct: form.normPct.value !== "" ? Number(form.normPct.value) : 2,
        coneWeight: form.coneWeight.value !== "" ? Number(form.coneWeight.value) : 1.2,
      };
      const n = lookupNorm(state.masters.master2, row.mixing, row.warpWeft);
      const c = lookupConeWeight(state.masters.master3, row.mixing);
      if (form.normPct.value === "" && n.ok) row.normPct = n.normPct;
      if (form.coneWeight.value === "" && c.ok) row.coneWeight = c.coneWeight;
      state.orders.push(row);
      if (form.normPct.value !== "") {
        state.overrides[id] = { ...state.overrides[id], normPct: form.normPct.value };
      }
      if (form.coneWeight.value !== "") {
        state.overrides[id] = { ...state.overrides[id], coneWeight: form.coneWeight.value };
      }
      state.selectedId = id;
      toast("Line added");
    }
    state.editingId = null;
    document.getElementById("dlg-line").close();
    persist();
    replan();
    setView("stage2");
  }

  function useMaster2Norms() {
    pushHistory();
    for (const o of state.orders) {
      state.overrides[o.id] = { ...state.overrides[o.id], useMasterNorm: true, normPct: "" };
    }
    for (const id of Object.keys(state.overrides)) {
      const ov = state.overrides[id];
      delete ov.normPct;
      ov.useMasterNorm = true;
    }
    persist();
    replan();
    toast("Using Master2 norms where Mixing matches");
  }

  function verifySeed() {
    // Always classic path + seed masters/orders (regression, not session auto-plan)
    const demoPlan = plan(cloneOrders(seedData.orders), seedData, {}, {}, {});
    const result = runAcceptance(demoPlan, seedData.acceptance);
    const box = document.getElementById("verify-result");
    box.className = "verify-box " + (result.allPass ? "pass" : "fail");
    const lines = result.checks
      .map((c) => {
        const fails = c.tests.filter((t) => !t.pass);
        if (!fails.length) return `✓ ${c.productCode.slice(0, 40)}… (${c.lineNos})`;
        return `✗ ${c.productCode.slice(0, 40)}…\n  ${fails.map((t) => `${t.name}: expected ${t.expected}, got ${t.actual}`).join("\n  ")}`;
      })
      .join("\n");
    box.textContent = `${result.allPass ? "PASS" : "FAIL"} — ${result.pass}/${result.total}\n${lines}`;
    toast(result.allPass ? `Verify PASS ${result.pass}/${result.total}` : `Verify FAIL ${result.fail} issues`);
  }

  function verifyMultiCreel() {
    const pack = window.AURO_MULTI_CREEL;
    const demoPlan = plan(cloneOrders(pack.orders), seedData, {}, {}, { autoPlan: true });
    const result = runMultiCreelCheck(demoPlan, pack.expectations);
    const box = document.getElementById("verify-creel-result");
    box.className = "verify-box " + (result.allPass ? "pass" : "fail");
    const lines = result.checks
      .map((c) => {
        const fails = c.tests.filter((t) => !t.pass);
        if (!fails.length) {
          const note = c.tests.map((t) => `${t.name}: ${t.actual}`).join(" · ");
          return `✓ ${c.labRef}${note ? `\n  ${note}` : ""}`;
        }
        return `✗ ${c.labRef}\n  ${fails.map((t) => `${t.name}: expected ${t.expected}, got ${t.actual}`).join("\n  ")}`;
      })
      .join("\n");
    box.textContent = `${result.allPass ? "PASS" : "FAIL"} — ${result.pass}/${result.total}\n${lines}\nDK NAVY workbook vessel 200 cannot hold 221 packages; the model uses the smallest Master1 vessel that keeps fill ≥ 90%.`;
    toast(result.allPass ? `Multi-creel PASS ${result.pass}/${result.total}` : `Multi-creel FAIL ${result.fail} issues`);
  }

  function loadMultiCreel() {
    pushHistory();
    seedMultiCreel({ resetMasters: true });
    persist();
    replan();
    setView("stage2");
    toast("Loaded multi-creel example");
  }

  /* —— helpers —— */
  function esc(s) {
    return String(s ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function fmt(n, d = 2) {
    if (n == null || n === "" || Number.isNaN(Number(n))) return "—";
    return numFmt(d).format(Number(n));
  }

  const RULE_FIELDS = [
    ["loomMultiple", "Loom multiple"],
    ["secondChoiceGateDays", "Second-choice gate (days)"],
    ["secondChoiceDays", "Second choice (days)"],
    ["prepDays", "Warping / sizing days"],
    ["packDays", "Packing days"],
    ["secondChoiceExtraDays", "Second-choice extra days"],
    ["splitAfterDays", "Split beams after (days)"],
    ["yarnPushDays", "Yarn push (days)"],
    ["targetBeamM", "Target beam (m)"],
    ["minBeamAjM", "Airjet min beam (m)"],
    ["minBeamRapierM", "Rapier min beam (m)"],
  ];

  function renderRules() {
    const form = document.getElementById("form-rules");
    if (!form || !window.AuroCommitment) return;
    const rules = window.AuroCommitment.defaultRules(state.rules);
    state.rules = rules;
    form.innerHTML = RULE_FIELDS.map(([key, label]) =>
      `<label>${esc(label)}<input name="${esc(key)}" type="number" step="any" value="${esc(rules[key])}"></label>`
    ).join("");
  }

  function saveRules() {
    const form = document.getElementById("form-rules");
    if (!form) return;
    const next = {};
    RULE_FIELDS.forEach(([key]) => {
      next[key] = Number(form.elements[key].value);
    });
    state.rules = window.AuroCommitment.defaultRules(next);
    persist();
    toast("Weaving rules saved");
  }

  function readCommitForm() {
    const form = document.getElementById("form-commit");
    if (!form) return state.commitOrder || {};
    const val = (name) => form.elements[name]?.value;
    const num = (name) => {
      const raw = val(name);
      return raw === "" || raw == null ? null : Number(raw);
    };
    return {
      docNo: val("docNo"),
      customerDate: val("customerDate"),
      approvalDate: val("approvalDate"),
      revisedCrDate: val("revisedCrDate") || null,
      construction: val("construction"),
      greyK1: val("greyK1"),
      loomsQty: val("loomsQty"),
      k5Code: val("k5Code"),
      k5Days: num("k5Days"),
      greigeMetres: num("greigeMetres"),
      creels: num("creels") || 1,
      loomFamily: val("loomFamily") || "AJ",
      loomType: val("loomType"),
      metresPerDay: num("metresPerDay"),
      rpm: num("rpm"),
      ppi: num("ppi"),
      efficiency: num("efficiency"),
      reedCount: num("reedCount"),
      reedSpace: num("reedSpace"),
      plannedLooms: num("plannedLooms"),
      engagedReeds: num("engagedReeds") || 0,
      reedCost: num("reedCost"),
      yarnComment: val("yarnComment"),
      yarnCount: val("yarnCount"),
      stockKg: num("stockKg"),
      pendingKg: num("pendingKg"),
      yarnDate: val("yarnDate") || null,
    };
  }

  function renderCommitForm() {
    const form = document.getElementById("form-commit");
    const order = state.commitOrder;
    if (!form || !order) return;
    Object.keys(order).forEach((key) => {
      if (form.elements[key] && order[key] != null) form.elements[key].value = order[key];
    });
  }

  function fillK5Days() {
    const form = document.getElementById("form-commit");
    if (!form || !state.constraints) return;
    const days = state.constraints.k5Days(form.elements.k5Code.value);
    if (days != null) form.elements.k5Days.value = days;
  }

  function lookupYarnIntoForm() {
    const form = document.getElementById("form-commit");
    if (!form || !state.constraints) return null;
    const hit = state.constraints.lookupGreyYarn({
      comment: form.elements.yarnComment.value,
      count: form.elements.yarnCount.value,
    });
    if (!hit) return null;
    if (form.elements.stockKg.value === "") form.elements.stockKg.value = hit.stockKg;
    if (form.elements.pendingKg.value === "") form.elements.pendingKg.value = hit.pendingKg;
    if (!form.elements.yarnDate.value && hit.yarnDate) form.elements.yarnDate.value = hit.yarnDate;
    return hit;
  }

  function planOrder(opts = {}) {
    if (!window.AuroChain) {
      toast("Planning chain is not loaded");
      return;
    }
    if (!state.orders.length) {
      if (!opts.quiet) toast("Add dyeing lines before planning the order");
      return;
    }
    const formOrder = readCommitForm();
    if (!formOrder.customerDate || !formOrder.approvalDate || !formOrder.greigeMetres) {
      if (!opts.quiet) {
        setView("stage3");
        toast("Enter customer date, approval date, and greige metres");
      }
      return;
    }
    const preview = readCommitForm();
    const mixingLines = state.orders.some((line) => line.mixing);
    if (!(mixingLines && preview.stockKg == null && preview.pendingKg == null)) lookupYarnIntoForm();
    const order = { ...(state.commitOrder || {}), ...readCommitForm() };
    if (order.k5Days == null && state.constraints) {
      const days = state.constraints.k5Days(order.k5Code);
      if (days != null) {
        order.k5Days = days;
        const k5Field = document.getElementById("form-commit")?.elements.k5Days;
        if (k5Field) k5Field.value = days;
      }
    }
    const yarn = {
      stockKg: order.stockKg,
      pendingKg: order.pendingKg,
      yarnDate: order.yarnDate,
    };
    const hasYarn = order.stockKg != null || order.pendingKg != null;
    const constraints = state.constraints || {
      rules: state.rules,
      k5Days: () => order.k5Days,
      reedAvailable: () => null,
      loomWindow: () => ({ start: null, end: null, shifted: false }),
    };
    constraints.rules = state.rules;
    if (!opts.quiet) pushHistory();
    const result = window.AuroChain.planChain(
      {
        ...order,
        rules: state.rules,
        yarn: hasYarn ? yarn : null,
        yarnOk: hasYarn ? undefined : true,
        lines: state.orders,
        overrides: state.overrides,
        vesselOverrides: state.vesselOverrides,
      },
      constraints,
      planData(),
      { autoPlan: true }
    );
    state.commitOrder = order;
    state.chain = result;
    state.orders = result.lines;
    state.autoPlanMode = true;
    state.plan = result.dyeing;
    persist();
    renderAll();
    if (!opts.stay) setView("stage3");
    if (!opts.quiet) toast(result.shiftReason ? "Planned · " + result.shiftReason : "Order planned");
  }

  function showDate(iso) {
    if (!iso) return "—";
    const d = new Date(String(iso) + "T00:00:00");
    return Number.isNaN(d.getTime()) ? String(iso) : dateFmt.format(d);
  }

  function statusTag(ok, yes, no) {
    return `<span class="tag ${ok ? "ok" : "bad"}">${ok ? yes : no}</span>`;
  }

  function renderChain() {
    const kpis = document.getElementById("commit-kpis");
    const trace = document.getElementById("commit-trace");
    const yarnBox = document.getElementById("yarn-balance");
    const chain = state.chain;
    if (!kpis || !trace || !yarnBox) return;
    const stepsBox = document.getElementById("plan-steps");
    if (!chain) {
      kpis.innerHTML = "";
      trace.textContent = "Enter the order and run Plan order.";
      yarnBox.innerHTML = `<p class="empty-note">Plan an order to see the grey-yarn check.</p>`;
      if (stepsBox) stepsBox.innerHTML = `<li class="plan-step-empty">Plan the order to see the seven steps.</li>`;
      const plotBody = document.querySelector("#tbl-loom-plot tbody");
      if (plotBody) plotBody.innerHTML = `<tr><td colspan="4">Plan an order to plot looms.</td></tr>`;
      return;
    }
    const c = chain.commitment;
    kpis.innerHTML = [
      ["Customer", state.commitOrder?.customerDate],
      ["Weaving CR", c.weavingCommitment],
      ["Dyed yarn", chain.dyeingDate],
      ["Earliest weave", chain.weaveStart],
      ["Greige date", chain.greigeDate],
      ["Commitment", chain.offeredCommitment],
    ].map(([k, v]) => `<div class="kpi"><div class="k">${esc(k)}</div><div class="v">${esc(showDate(v))}</div></div>`).join("")
      + (chain.shiftReason ? `<p class="shift-note">Moved by ${esc(chain.shiftReason)}</p>` : "");

    if (stepsBox) {
      stepsBox.innerHTML = (chain.steps || []).map((step) => `<li>
        <strong>${esc(step.name)}</strong>
        <span>${esc(step.detail)}</span>
      </li>`).join("") || `<li class="plan-step-empty">No planning steps returned.</li>`;
    }

    const steps = (chain.steps || []).map((step) => `${step.n}. ${step.name}: ${step.detail}`);
    const match = chain.loomMatch && chain.loomMatch.row;
    const lines = [
      ...steps,
      "",
      `Gap days: ${fmt(c.gapDays, 1)}`,
      `Second choice: ${c.secondChoice ? "yes — " + (c.secondChoiceReason || "") : "no"}`,
      `Anchor: ${c.anchorDate}`,
      `K5 days: ${fmt(c.k5Days, 2)}${chain.k5Missing ? " (code not in lead-time master)" : ""}`,
      `Weaving commitment: ${c.weavingCommitment}`,
      `Metres/day: ${fmt(c.metresPerDay, 2)}`,
      `Unsplit loom days: ${fmt(c.unsplitDays, 2)}`,
      `Beams: ${c.beamCount} × ${fmt(c.beamLength, 1)} m · parallel looms ${c.parallelLooms}`,
      `Weave days: ${fmt(c.weaveDays, 2)} · taper days ${fmt(c.taperDays, 2)}`,
      `Offsets: prep ${c.prepDays} + pack ${c.packDays} + second-choice extra ${c.extraDays}`,
      `Dyed-yarn offset: ${fmt(c.dyedOffsetDays, 2)} days → ${c.dyedYarnDate}`,
      `Yarn offer: ${c.yarnOfferDate || "—"}`,
      `Dyeing date used: ${chain.dyeingDate}`,
      match
        ? `Loom match: ${match.greyK1} · ${match.loomType} · ${fmt(match.prodPerLoom, 0)} m/day · ${(chain.loomMatch.reasons || []).join(", ")}`
        : "Loom match: none on the loom plan",
      `Weave start: ${chain.weaveStart || "—"}`,
      `Loom window: ${chain.loomWindow?.start || "—"} to ${chain.loomWindow?.end || "—"}${chain.loomWindow?.shifted ? " (shifted)" : ""}`,
      `Greige date: ${chain.greigeDate || "—"}`,
      chain.reed
        ? `Reed buy: ${chain.reed.toProcure} (available ${fmt(chain.reed.available, 0)}, cost ${fmt(chain.reed.cost, 0)})${chain.reed.warning ? " · " + chain.reed.warning : ""}`
        : "Reed buy: no reed lookup",
      `Vessel lots: ${chain.dyeing ? chain.dyeing.summary.length : 0}`,
    ];
    trace.textContent = lines.join("\n");

    const plotBody = document.querySelector("#tbl-loom-plot tbody");
    if (plotBody) {
      const plot = chain.loomWindow?.plot || [];
      plotBody.innerHTML = plot.length
        ? plot.map((row) => `<tr><td>${esc(row.date)}</td><td>${esc(row.booked)}</td><td>${esc(row.free)}</td><td>${esc(row.assigned)}</td></tr>`).join("")
        : `<tr><td colspan="4">No loom days plotted.</td></tr>`;
    }

    const y = chain.yarn || {};
    const checks = chain.yarnChecks;
    const yarnDate = chain.yarnLookup?.yarnDate || state.commitOrder?.yarnDate || "";
    let html = `<div class="yarn-summary">
      <div><span>Need</span><strong>${esc(fmt(chain.needKg, 2))} kg</strong></div>
      <div><span>Stock</span><strong>${esc(fmt(y.stockKg, 2))} kg</strong></div>
      <div><span>Dyed-yarn pending</span><strong>${esc(fmt(y.pendingKg, 2))} kg</strong></div>
      <div><span>Stock − pending</span><strong>${esc(fmt(y.difference, 2))} kg</strong></div>
      <div><span>Grey yarn date</span><strong>${esc(showDate(yarnDate))}</strong></div>
      <div><span>Cover</span>${statusTag(!!(checks ? checks.ok : y.ok), "Covered", "Short")}</div>
    </div>`;
    if (chain.yarnLookup && chain.yarnLookup.matches != null) {
      html += `<p class="empty-note">Dashboard matches: ${esc(chain.yarnLookup.matches)}. Per-day flow ${esc(fmt(chain.yarnLookup.perDayFlow, 2))}.</p>`;
    }
    if (checks) {
      html += `<h3 class="yarn-sub">Count-wise</h3>
        <div class="table-wrap"><table class="data"><thead><tr>
          <th>Count</th><th>Need kg</th><th>Stock kg</th><th>Pending kg</th><th>Difference</th><th>Cover</th>
        </tr></thead><tbody>${checks.counts.map((row) => `<tr>
          <td>${esc(row.count)}</td>
          <td>${esc(fmt(row.needKg, 2))}</td>
          <td>${esc(fmt(row.stockKg, 2))}</td>
          <td>${esc(fmt(row.pendingKg, 2))}</td>
          <td>${esc(fmt(row.difference, 2))}</td>
          <td>${statusTag(row.ok, "Covered", "Short")}</td>
        </tr>`).join("")}</tbody></table></div>
        <h3 class="yarn-sub">Mixings</h3>
        <div class="table-wrap"><table class="data"><thead><tr>
          <th>Mixing</th><th>Warp kg</th><th>Weft kg</th><th>Need kg</th><th>Stock kg</th><th>Pending kg</th><th>Difference</th><th>Yarn date</th><th>Cover</th>
        </tr></thead><tbody>${checks.mixings.map((row) => `<tr>
          <td>${esc(row.mixing)}${row.normMissing ? `<small class="row-note">Norm missing</small>` : ""}${row.found ? "" : `<small class="row-note">Not on dashboard</small>`}</td>
          <td>${esc(fmt(row.warpKg, 2))}</td>
          <td>${esc(fmt(row.weftKg, 2))}</td>
          <td>${esc(fmt(row.needKg, 2))}</td>
          <td>${esc(fmt(row.stockKg, 2))}</td>
          <td>${esc(fmt(row.pendingKg, 2))}</td>
          <td>${esc(fmt(row.difference, 2))}</td>
          <td>${esc(row.yarnDate ? showDate(row.yarnDate) : "—")}</td>
          <td>${statusTag(row.ok, "Covered", "Short")}</td>
        </tr>`).join("")}</tbody></table></div>`;
    }
    yarnBox.innerHTML = html;
  }

  function renderOrderIdentity() {
    const box = document.getElementById("order-identity");
    if (!box) return;
    const order = state.commitOrder;
    if (!order || !order.docNo) {
      box.innerHTML = `<p class="order-empty">No weaving order loaded. Load BLS81_S81-26004190, or enter the dates and greige metres.</p>`;
      return;
    }
    const warp = state.orders.filter((line) => String(line.warpWeft).toUpperCase() !== "WEFT").reduce((sum, line) => sum + (Number(line.orderQty) || 0), 0);
    const weft = state.orders.filter((line) => String(line.warpWeft).toUpperCase() === "WEFT").reduce((sum, line) => sum + (Number(line.orderQty) || 0), 0);
    const facts = [
      ["Customer", order.customer || "—"],
      ["Customer date", showDate(order.customerDate)],
      ["Revised CR", showDate(order.revisedCrDate)],
      ["Grey K1", order.greyK1 || "—"],
      ["Dyeing SO", order.dyeingSo || "—"],
      ["Lines", String(state.orders.length)],
      ["Warp", warp.toFixed(2) + " kg"],
      ["Weft", weft.toFixed(2) + " kg"],
    ];
    if (order.warpReq != null) facts.push(["Warp req", String(order.warpReq)], ["Weft req", String(order.weftReq)]);
    box.innerHTML = `<div class="order-board-head">
        <div>
          <p class="order-kicker">${esc(order.customer || "Weaving order")}</p>
          <h2>${esc(order.docNo)}</h2>
          <p class="order-construction">${esc(order.construction || "Construction not set")}</p>
        </div>
        <dl class="order-facts">${facts.map(([k, v]) => `<div><dt>${esc(k)}</dt><dd>${esc(v)}</dd></div>`).join("")}</dl>
      </div>`;
  }

  function loadWeaveOrder() {
    const pack = (state.weaveOrders || [])[0];
    if (!pack) {
      toast("Weaving order file is not loaded");
      return;
    }
    pushHistory();
    state.commitOrder = {
      ...pack.order,
      loomFamily: "AJ",
      loomType: "",
      plannedLooms: null,
      engagedReeds: 0,
      reedCost: 10000,
      stockKg: null,
      pendingKg: null,
      yarnDate: null,
    };
    state.orders = cloneOrders(pack.lines);
    state.selectedId = state.orders[0]?.id || null;
    state.overrides = {};
    state.vesselOverrides = {};
    state.chain = null;
    const form = document.getElementById("form-commit");
    if (form) {
      ["metresPerDay", "rpm", "ppi", "efficiency", "yarnComment", "yarnCount", "stockKg", "pendingKg", "yarnDate", "loomType", "plannedLooms", "k5Days"].forEach((name) => {
        if (form.elements[name]) form.elements[name].value = "";
      });
    }
    renderCommitForm();
    fillK5Days();
    renderOrderIdentity();
    persist();
    replan();
    toast("Loaded " + pack.order.docNo);
  }

  function loadWeaveExample() {
    const fixture = (window.AURO_WEAVE_FIXTURES || [])[0];
    if (!fixture) return;
    state.commitOrder = { ...fixture.order, loomFamily: "AJ", loomType: "ZAX(4C)", plannedLooms: 1, reedCount: 96, reedSpace: 73 };
    renderCommitForm();
    persist();
    toast("Loaded 11 Dec Ex.1");
  }

  function verifyWeave() {
    const box = document.getElementById("verify-weave-result");
    const fixtures = window.AURO_WEAVE_FIXTURES || [];
    const rules = window.AuroCommitment.defaultRules(state.rules);
    let pass = 0;
    let fail = 0;
    const rows = fixtures.map((fx) => {
      const got = window.AuroCommitment.planCommitment(fx.order, rules);
      const checks = [];
      const expect = fx.expect;
      if (expect.secondChoice != null) checks.push(["second choice", got.secondChoice === expect.secondChoice]);
      if (expect.weavingCommitment) checks.push(["weaving commitment", got.weavingCommitment === expect.weavingCommitment]);
      if (expect.parallelLooms != null) checks.push(["parallel looms", got.parallelLooms === expect.parallelLooms]);
      if (expect.beamCount != null) checks.push(["beams", got.beamCount === expect.beamCount]);
      if (expect.taperDays != null) checks.push(["taper", got.taperDays === expect.taperDays]);
      if (expect.extraDays != null) checks.push(["extra days", got.extraDays === expect.extraDays]);
      const ok = checks.every((c) => c[1]);
      if (ok) pass += 1;
      else fail += 1;
      const detail = checks.map(([n, p]) => `${p ? "ok" : "fail"} ${n}`).join(", ");
      return `${ok ? "PASS" : "FAIL"} ${fx.name}: ${detail} · dyed ${got.dyedYarnDate} · offset ${got.dyedOffsetDays.toFixed(2)}`;
    });
    box.className = "verify-box " + (fail ? "fail" : "pass");
    box.textContent = `${pass} passed, ${fail} failed\n` + rows.join("\n");
  }

  /* —— wire UI —— */
  function bind() {
    document.querySelectorAll(".nav-btn[data-view]").forEach((btn) => {
      btn.addEventListener("click", () => setView(btn.dataset.view));
    });

    document.querySelectorAll("[data-vessel-tab]").forEach((btn) => {
      btn.addEventListener("click", () => setVesselTab(btn.dataset.vesselTab));
    });
    document.querySelectorAll("[data-masters-tab]").forEach((btn) => {
      btn.addEventListener("click", () => setMastersTab(btn.dataset.mastersTab));
    });

    document.getElementById("btn-plan").addEventListener("click", () => {
      replan();
      setView("vessels");
      setVesselTab("ai");
      toast("Plan recomputed");
    });
    document.getElementById("btn-auto-plan").addEventListener("click", autoPlan);
    document.getElementById("btn-auto-plan-inline")?.addEventListener("click", autoPlan);
    document.getElementById("btn-auto-plan-vessels")?.addEventListener("click", autoPlan);
    document.getElementById("btn-goto-vessels")?.addEventListener("click", () => {
      setView("vessels");
      setVesselTab(state.vesselTab || "ai");
    });
    document.getElementById("btn-undo").addEventListener("click", undo);
    document.getElementById("btn-new-line").addEventListener("click", () => openLineDialog(null));
    document.getElementById("btn-new-line-2").addEventListener("click", () => openLineDialog(null));
    document.getElementById("btn-load-demo-inline").addEventListener("click", () => {
      pushHistory();
      seedDemo({ resetMasters: true });
      persist();
      replan();
      toast("Loaded example2 demo");
    });
    document.getElementById("btn-load-demo").addEventListener("click", () => {
      pushHistory();
      seedDemo({ resetMasters: true });
      persist();
      replan();
      toast("Loaded example2 demo");
    });
    document.getElementById("btn-load-creel-inline")?.addEventListener("click", loadMultiCreel);
    document.getElementById("btn-load-creel")?.addEventListener("click", loadMultiCreel);
    document.getElementById("btn-verify-creel")?.addEventListener("click", verifyMultiCreel);
    document.getElementById("btn-reset-session").addEventListener("click", () => {
      pushHistory();
      localStorage.removeItem(STORAGE_KEY);
      seedDemo({ resetMasters: true });
      persist();
      replan();
      toast("Session reset to demo");
    });
    document.getElementById("btn-clear-orders").addEventListener("click", clearOrders);
    document.getElementById("btn-use-master2").addEventListener("click", useMaster2Norms);
    document.getElementById("btn-verify").addEventListener("click", verifySeed);
    document.getElementById("btn-verify-weave")?.addEventListener("click", verifyWeave);
    document.getElementById("btn-plan-order")?.addEventListener("click", planOrder);
    document.getElementById("btn-plan-order-s3")?.addEventListener("click", planOrder);
    document.getElementById("btn-load-weave")?.addEventListener("click", loadWeaveExample);
    document.getElementById("btn-load-order")?.addEventListener("click", loadWeaveOrder);
    document.getElementById("btn-rules-save")?.addEventListener("click", saveRules);
    document.getElementById("form-commit")?.elements.k5Code?.addEventListener("change", fillK5Days);
    document.getElementById("form-commit")?.elements.yarnComment?.addEventListener("change", lookupYarnIntoForm);
    document.getElementById("btn-copy-plan").addEventListener("click", copyVesselPlan);
    document.getElementById("btn-copy-csv").addEventListener("click", copyVesselPlan);
    document.getElementById("btn-download-csv").addEventListener("click", downloadVesselPlan);
    document.getElementById("lot-panel-close").addEventListener("click", () => {
      state.heatSelection = null;
      renderHeat();
      renderLotPanel();
    });

    document.getElementById("btn-m1-save")?.addEventListener("click", saveMaster1FromTable);
    document.getElementById("btn-m2-save")?.addEventListener("click", saveMaster2FromTable);
    document.getElementById("btn-m3-save")?.addEventListener("click", saveMaster3FromTable);
    document.getElementById("btn-m1-add")?.addEventListener("click", addMaster1Row);
    document.getElementById("btn-m2-add")?.addEventListener("click", addMaster2Row);
    document.getElementById("btn-m3-add")?.addEventListener("click", addMaster3Row);
    document.getElementById("btn-reset-masters")?.addEventListener("click", resetMastersToSeed);
    document.getElementById("btn-reset-masters-settings")?.addEventListener("click", resetMastersToSeed);

    document.querySelectorAll("[data-lines-mode]").forEach((btn) => {
      btn.addEventListener("click", () => setLinesMode(btn.dataset.linesMode));
    });

    const form = document.getElementById("form-line");
    form.addEventListener("submit", saveLineFromForm);
    document.getElementById("dlg-cancel").addEventListener("click", () => {
      document.getElementById("dlg-line").close();
    });
    form.productCode.addEventListener("input", () => {
      if (!state.editingId || !form.mixing.value) {
        form.mixing.value = deriveMixing(form.productCode.value);
      }
      updateLinePreview();
    });
    ["orderQty", "mixing", "warpWeft", "normPct", "coneWeight"].forEach((name) => {
      form[name].addEventListener("input", updateLinePreview);
    });

    document.addEventListener("keydown", (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key === "z" && !e.target.matches("input, textarea, select")) {
        e.preventDefault();
        undo();
      }
      if ((e.ctrlKey || e.metaKey) && e.key === "n") {
        e.preventDefault();
        openLineDialog(null);
      }
    });
  }

  function boot() {
    if (!loadSession()) seedDemo({ resetMasters: true });
    if (!state.masters?.master1) state.masters = cloneMasters(seedData);
    if (!state.rules || state.rules.prepDays == null) {
      state.rules = window.AuroCommitment.defaultRules(state.rules);
    }
    bind();
    setVesselTab(state.vesselTab || "ai");
    setMastersTab(state.mastersTab || "m1");
    replan();
    renderCommitForm();
    renderOrderIdentity();
    setView("stage3");
    const constraintsReady = window.AuroConstraints?.loadConstraints
      ? window.AuroConstraints.loadConstraints()
          .then((loaded) => {
            state.constraints = loaded;
            state.constraints.rules = state.rules;
          })
          .catch(() => {
            toast("Constraint snapshots did not load. Stock, looms, and reeds stay on the form.");
          })
      : Promise.resolve();
    const ordersReady = fetch("data/weave-orders.json")
      .then((res) => (res.ok ? res.json() : null))
      .then((pack) => {
        state.weaveOrders = (pack && pack.orders) || [];
      })
      .catch(() => {
        state.weaveOrders = [];
      });
    Promise.all([constraintsReady, ordersReady]).then(() => {
      if (state.commitOrder?.customerDate && state.orders.length) {
        planOrder({ quiet: true, stay: true });
      }
    });
  }

  boot();
})();
