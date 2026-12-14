/**
 * December weaving-logic fixtures. Run: node tests/commitment.test.js
 * Expected dates are the workbook formulas, not values copied from a planner.
 */
const fs = require("fs");
const path = require("path");
const vm = require("vm");

const root = path.join(__dirname, "..");
const ctx = { window: {}, console };
vm.createContext(ctx);
vm.runInContext(fs.readFileSync(path.join(root, "js/commitment.js"), "utf8"), ctx);
const C = ctx.window.AuroCommitment;
if (!C) {
  console.error("FAIL AuroCommitment missing");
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
function near(a, b, tol = 0.01) {
  return Math.abs(Number(a) - Number(b)) <= tol;
}
function addDays(iso, days) {
  const d = new Date(iso + "T00:00:00Z");
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}
function daysBetween(a, b) {
  return Math.round((Date.parse(b + "T00:00:00Z") - Date.parse(a + "T00:00:00Z")) / 86400000);
}

const rules = C.defaultRules();

// Loom Production sheet: RPM * 36.58 / PPI * efficiency
const aj = C.loomMetresPerDay({ rpm: 770, ppi: 86, efficiency: 0.88 }, rules);
const rp = C.loomMetresPerDay({ rpm: 500, ppi: 86, efficiency: 0.85 }, rules);
check("airjet metres/day", near(aj, 288.21637209302327, 0.001), aj);
check("rapier metres/day", near(rp, 180.77325581395348, 0.001), rp);

// 11 Dec Ex.1 — gap 39 days, customer anchor, divisor 1, no extra 4
{
  const r = C.planCommitment({
    customerDate: "2027-01-17",
    approvalDate: "2026-12-09",
    k5Days: 6,
    greigeMetres: 1981,
    metresPerDay: 345,
    creels: 1,
    yarnOk: true,
  }, rules);
  const weaveDays = 1981 / 345;
  const weaveCr = addDays("2027-01-17", -6);
  const dyed = addDays(weaveCr, -(weaveDays + 4 + 2));
  check("ex1 anchor uses customer date", r.secondChoice === false && r.anchorDate === "2027-01-17", r.anchorDate);
  check("ex1 weaving commitment", r.weavingCommitment === weaveCr, r.weavingCommitment);
  check("ex1 weave days", near(r.weaveDays, weaveDays), r.weaveDays);
  check("ex1 taper", r.taperDays === 0, r.taperDays);
  check("ex1 dyed offset", near(r.dyedOffsetDays, weaveDays + 6, 0.01), r.dyedOffsetDays);
}

// 11 Dec Ex.1 (2) — gap 19, second choice, divisor 4, extra 4
{
  const r = C.planCommitment({
    customerDate: "2026-12-20",
    approvalDate: "2026-12-01",
    k5Days: 5,
    greigeMetres: 8052,
    metresPerDay: 335,
    creels: 2,
    yarnOk: true,
    forceParallelLooms: 4,
  }, rules);
  const weaveCr = addDays("2026-12-01", 45 - 5);
  const weaveDays = (8052 / 4) / 335;
  check("ex1b second choice", r.secondChoice === true, r.secondChoice);
  check("ex1b weaving commitment", r.weavingCommitment === weaveCr, `${r.weavingCommitment} vs ${weaveCr}`);
  check("ex1b parallel looms", r.parallelLooms === 4, r.parallelLooms);
  check("ex1b weave days", near(r.weaveDays, weaveDays), r.weaveDays);
  check("ex1b extra second-choice days", r.extraDays === 4, r.extraDays);
  check("ex1b dyed offset", near(r.dyedOffsetDays, weaveDays + 4 + 2 + 4, 0.01), r.dyedOffsetDays);
}

// 11 Dec Ex.1 (3) — yarn not ok forces second choice even though gap is 44
{
  const r = C.planCommitment({
    customerDate: "2027-01-22",
    approvalDate: "2026-12-09",
    k5Days: 11,
    greigeMetres: 7100,
    metresPerDay: 262,
    creels: 2,
    yarnOk: false,
    yarnDate: "2026-12-17",
    forceParallelLooms: 4,
  }, rules);
  const weaveCr = addDays("2026-12-09", 45 - 11);
  const weaveDays = (7100 / 4) / 262;
  check("ex1c yarn short uses second choice", r.secondChoice === true && r.weavingCommitment === weaveCr, r.weavingCommitment);
  check("ex1c weave days", near(r.weaveDays, weaveDays), r.weaveDays);
  const gap = r.dyedOffsetDays == null ? 0 : (Date.parse(r.dyedYarnDate + "T00:00:00Z") - Date.parse("2026-12-17T00:00:00Z")) / 86400000;
  const inside = gap < 10;
  check("ex1c yarn offer when dyed date is inside 10 days", inside ? r.yarnOfferDate === addDays("2026-12-17", 10) : r.yarnOfferDate == null, `${r.dyedYarnDate} offer ${r.yarnOfferDate} gap ${gap}`);
}

// Single beam — 4000 m at 288, under 20 days, no taper
{
  const r = C.planCommitment({
    customerDate: "2026-12-31",
    approvalDate: "2026-11-01",
    k5Days: 5,
    greigeMetres: 4000,
    metresPerDay: 288,
    creels: 2,
    yarnOk: true,
    forceParallelLooms: 1,
  }, rules);
  const weaveCr = addDays("2026-12-31", -5);
  const weaveDays = 4000 / 288;
  check("single weaving commitment", r.weavingCommitment === weaveCr, r.weavingCommitment);
  check("single no split", r.beamCount === 1 && r.taperDays === 0, `${r.beamCount}/${r.taperDays}`);
  check("single dyed offset", near(r.dyedOffsetDays, weaveDays + 6, 0.01), r.dyedOffsetDays);
}

// Multiple beam — 12000 m, 2 creels, pick 4 beams of 3000, taper 4
{
  const r = C.planCommitment({
    customerDate: "2026-12-31",
    approvalDate: "2026-11-01",
    k5Days: 5,
    greigeMetres: 12000,
    metresPerDay: 288,
    creels: 2,
    loomFamily: "AJ",
    yarnOk: true,
  }, rules);
  check("multi splits to 4 beams", r.beamCount === 4, r.beamCount);
  check("multi beam length 3000", near(r.beamLength, 3000), r.beamLength);
  check("multi weave days", near(r.weaveDays, 3000 / 288), r.weaveDays);
  check("multi taper equals beam count", r.taperDays === 4, r.taperDays);
  const weaveCr = addDays("2026-12-31", -5);
  check("multi dyed offset", near(r.dyedOffsetDays, 3000 / 288 + 4 + 4 + 2, 0.01), r.dyedOffsetDays);
}

// Grey yarn: need uses the same norm uplift as Stage 2
{
  const need = C.greyYarnNeed([{ orderQty: 100, normPct: 4.5 }, { orderQty: 50, normPct: 2 }]);
  check("grey need uplift", near(need, 100 * 1.045 + 50 * 1.02), need);
  const bal = C.yarnBalance({ stockKg: 80, pendingKg: 30, needKg: 40 });
  check("yarn covered", bal.ok === true && near(bal.difference, 50), bal);
  const short = C.yarnBalance({ stockKg: 10, pendingKg: 30, needKg: 40 });
  check("yarn short", short.ok === false && near(short.difference, -20), short);
}

// Reed buy: planned − available − engaged
{
  const buy = C.reedBuy({ plannedLooms: 16, available: 1, engaged: 0, costPerReed: 10000 });
  check("reed to procure", buy.toProcure === 15 && buy.cost === 150000, buy);
  const none = C.reedBuy({ plannedLooms: 4, available: 8, engaged: 1 });
  check("reed surplus buys zero", none.toProcure === 0, none);
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
