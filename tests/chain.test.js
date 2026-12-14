/**
 * Chain: commitment date feeds Stage 2, then yarn / vessel / loom constraints move it.
 * Run: node tests/chain.test.js
 */
const fs = require("fs");
const path = require("path");
const vm = require("vm");

const root = path.join(__dirname, "..");
const ctx = { window: {}, console, localStorage: { getItem() { return null; }, setItem() {} } };
vm.createContext(ctx);
for (const file of [
  "js/data.js",
  "js/masters.js",
  "js/clubbing.js",
  "js/vessel-pack.js",
  "js/planner.js",
  "js/commitment.js",
  "js/constraints.js",
  "js/chain.js",
]) {
  vm.runInContext(fs.readFileSync(path.join(root, file), "utf8"), ctx, { filename: file });
}

const { planChain } = ctx.window.AuroChain || {};
if (!planChain) {
  console.error("FAIL planChain missing");
  process.exit(1);
}

let pass = 0;
let fail = 0;
function check(name, cond, detail) {
  if (cond) {
    pass += 1;
    console.log("PASS", name);
  } else {
    fail += 1;
    console.log("FAIL", name, detail || "");
  }
}

const data = ctx.window.AURO_DATA;
const lines = JSON.parse(JSON.stringify(data.orders)).slice(0, 2);

const baseOrder = {
  customerDate: "2027-01-17",
  approvalDate: "2026-12-09",
  k5Days: 6,
  greigeMetres: 1981,
  metresPerDay: 345,
  creels: 1,
  loomFamily: "AJ",
  loomType: "ZAX(4C)",
  reedCount: 96,
  reedSpace: 73,
  plannedLooms: 2,
  engagedReeds: 0,
  yarn: { stockKg: 5000, pendingKg: 100, yarnDate: null },
  lines,
};

const open = {
  rules: ctx.window.AuroCommitment.defaultRules(),
  k5Days: () => 6,
  reedAvailable: () => 20,
  loomWindow: () => ({ start: "2027-01-05", end: "2027-01-11", shifted: false }),
  vesselBlocked: () => false,
};

const result = planChain(baseOrder, open, data);
check("chain returns commitment", !!result.commitment && !!result.commitment.dyedYarnDate, result.commitment);
check("stage 2 plan exists", result.dyeing && result.dyeing.summary.length > 0, result.dyeing && result.dyeing.summary.length);
check(
  "dyeing req date is the dyed-yarn date",
  result.lines.every((l) => l.reqDate === result.commitment.dyedYarnDate) &&
    result.dyeing.summary.every((s) => s.inputDate === result.commitment.dyedYarnDate),
  result.commitment.dyedYarnDate
);
check("reed buy computed", result.reed && result.reed.toProcure === 0, result.reed);
check("example2 vessel math still packs", result.dyeing.summary[0].dyeingVessel != null, result.dyeing.summary[0]);

const shortYarn = planChain({
  ...baseOrder,
  yarn: { stockKg: 1, pendingKg: 100, yarnDate: "2027-01-20" },
}, open, data);
check("short yarn uses second choice", shortYarn.commitment.secondChoice === true, shortYarn.commitment.secondChoiceReason);
check(
  "yarn offer pushes the dyeing date",
  shortYarn.dyeingDate === shortYarn.commitment.yarnOfferDate || shortYarn.dyeingDate >= shortYarn.commitment.yarnOfferDate,
  `${shortYarn.dyeingDate} offer ${shortYarn.commitment.yarnOfferDate}`
);
check("shift reason names yarn", /yarn/i.test(shortYarn.shiftReason || ""), shortYarn.shiftReason);

let seen = [];
const blocked = planChain(baseOrder, {
  ...open,
  vesselBlocked: (date) => {
    seen.push(date);
    return date === result.commitment.dyedYarnDate;
  },
}, data);
check("blocked vessel day moves dyeing later", blocked.dyeingDate > result.commitment.dyedYarnDate, blocked.dyeingDate);
check("shift reason names vessels", /vessel/i.test(blocked.shiftReason || ""), blocked.shiftReason);

const loomShift = planChain(baseOrder, {
  ...open,
  loomWindow: (need) => ({
    start: "2027-01-20",
    end: "2027-01-26",
    shifted: true,
    wantedEnd: need.finishBy,
  }),
}, data);
check("late loom window moves commitment", loomShift.shiftReason && /loom/i.test(loomShift.shiftReason), loomShift.shiftReason);
check("loom window stored", loomShift.loomWindow && loomShift.loomWindow.start === "2027-01-20", loomShift.loomWindow);

function readJson(name) {
  return JSON.parse(fs.readFileSync(path.join(root, "data", name), "utf8"));
}
const snapshot = ctx.window.AuroConstraints.createConstraints({
  k5: readJson("k5.json"),
  loomTypes: readJson("loom-types.json"),
  reeds: readJson("reed-stock.json"),
  greyYarn: readJson("grey-yarn.json"),
  loomPlan: readJson("loom-plan.json"),
});
const weave = readJson("weave-orders.json").orders[0];
const real = planChain({
  ...weave.order,
  loomFamily: "AJ",
  lines: weave.lines,
}, snapshot, data);

check("real order keeps its five dyeing lines", real.lines.length === 5, real.lines.length);
check("warp and weft are both planned", real.lines.some((l) => l.warpWeft === "WARP") && real.lines.some((l) => l.warpWeft === "WEFT"));
check("dyeing kilograms stay the NEWDBAD quantities", Math.abs(real.lines.reduce((s, l) => s + l.orderQty, 0) - 807.29) < 0.01, real.lines.reduce((s, l) => s + l.orderQty, 0));
check("count-wise yarn check runs first", real.yarnChecks && real.yarnChecks.counts[0].count === "1/40.0", real.yarnChecks && real.yarnChecks.counts);
const mx = real.yarnChecks && real.yarnChecks.mixings.find((row) => row.mixing.includes("M/X50"));
const plain = real.yarnChecks && real.yarnChecks.mixings.find((row) => row.mixing.includes("AAAA0"));
check("short mixing is not covered by the other mixing", mx && mx.ok === false && plain && plain.ok === true, { mx, plain });
check("short yarn forces second choice", real.commitment.secondChoice === true, real.commitment.secondChoiceReason);
check("computed weaving CR matches the order revised CR", real.revisedCrMatch === true, `${real.commitment.weavingCommitment} vs ${weave.order.revisedCrDate}`);
check("loom match uses the order construction", real.loomMatch && real.loomMatch.row && real.loomMatch.row.construction === weave.order.construction, real.loomMatch);
check("loom choice keeps the weaving CR when a matching loom can hold it", real.loomWindow && real.loomWindow.shifted === false && real.greigeDate <= real.commitment.weavingCommitment, real.loomWindow);
check("stage 2 books the dyed-yarn date on these lines", real.lines.every((l) => l.reqDate === real.dyeingDate), real.dyeingDate);
check("joined mixing is packed on the dyed-yarn date", real.dyeing && real.dyeing.summary.length > 0 && real.dyeing.summary.every((row) => row.inputDate === real.dyeingDate), real.dyeing && real.dyeing.summary.length);
check(
  "missing mixing stays visible instead of being invented",
  real.dyeing.lines.some((line) => line.mixing.includes("AAAA0") && line.masterMissing),
  real.steps[2].detail
);
check("greige date is the loom plot end", real.greigeDate && real.loomWindow && real.greigeDate === real.loomWindow.end, real.greigeDate);
check("plot assigns the parallel looms", real.loomWindow.plot && real.loomWindow.plot.length > 0 && real.loomWindow.plot.every((day) => day.assigned === real.commitment.parallelLooms), real.loomWindow && real.loomWindow.plot && real.loomWindow.plot.length);
check("seven planning steps are returned", real.steps && real.steps.length === 7 && real.steps[6].name === "Greige date", real.steps);

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
