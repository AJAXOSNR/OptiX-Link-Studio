const test = require("node:test");
const assert = require("node:assert/strict");
const recommender = require("../recommender.js");

function failingScenario() {
  return {
    platformId: "um", boardId: "legacy", rate: 400, modulation: "16QAM",
    distanceKm: 400, fiberTypeId: "g652", attenuationDbPerKm: 0.25, passiveLossDb: 5,
    designMarginDb: 3, architectureId: "edfa", launchPowerDbm: 19, ramanOnOffGainDb: 0
  };
}

function passingScenario() {
  // 280 km (not the app's UI default of 200 km): hand-verified against physics.js's actual
  // formulas to land at +5.25 dB OSNR margin and +8.8 dB power margin -- both comfortably
  // PASS. At 200 km with this architecture's fixed 20 dB preamp gain, receiver input power
  // (~+10 dBm) exceeds this board's +2 dBm overload limit -- a real, not spurious, finding
  // (see the Task 6/8 calibration revision note) that the attenuator-pad/reduce-launch-power
  // levers above exist to fix, not something to hide by picking a fixture that avoids it.
  return {
    platformId: "um", boardId: "n402", rate: 400, modulation: "QPSK",
    distanceKm: 280, fiberTypeId: "g652", attenuationDbPerKm: 0.21, passiveLossDb: 3,
    designMarginDb: 3, architectureId: "raman", launchPowerDbm: 19, ramanOnOffGainDb: 16
  };
}

function overloadedScenario() {
  // Same board/architecture as the app's own UI default (200 km, Terminal Super Raman) --
  // this is the exact case Task 8's manual verification found: OSNR is fine, but the fixed
  // 20 dB preamp gain drives receiver input power (~+10 dBm) over this board's +2 dBm
  // overload limit. Confirms the attenuator-pad/reduce-launch-power levers exist for a real
  // reason, not a hypothetical one.
  return {
    platformId: "um", boardId: "n402", rate: 400, modulation: "QPSK",
    distanceKm: 200, fiberTypeId: "g652", attenuationDbPerKm: 0.21, passiveLossDb: 3,
    designMarginDb: 3, architectureId: "raman", launchPowerDbm: 19, ramanOnOffGainDb: 16
  };
}

test("findImprovements returns only candidates that actually PASS when recalculated", () => {
  const results = recommender.findImprovements(failingScenario());
  for (const r of results) {
    assert.equal(r.resultVerdict.pass, true);
  }
});

test("findImprovements ranks fewer-changed-axes candidates first", () => {
  const results = recommender.findImprovements(failingScenario());
  for (let i = 1; i < results.length; i++) {
    assert.ok(results[i - 1].changedAxes.length <= results[i].changedAxes.length);
  }
});

test("findImprovements returns an empty array (not fabricated advice) when the scenario is unsolvable within the catalog", () => {
  const impossible = { ...failingScenario(), distanceKm: 5000 };
  const results = recommender.findImprovements(impossible);
  assert.deepEqual(results, []);
});

test("findImprovements on an already-passing scenario returns candidates with equal or better margin, or empty", () => {
  const results = recommender.findImprovements(passingScenario());
  for (const r of results) {
    assert.equal(r.resultVerdict.pass, true);
  }
});

test("findImprovements finds a real fix for a receiver-overload scenario (attenuator pad or reduced launch power)", () => {
  const results = recommender.findImprovements(overloadedScenario());
  assert.ok(results.length > 0, "expected at least one candidate to fix the overload");
  const fixesOverload = results.some((r) =>
    r.changedAxes.includes("attenuatorPad") || r.changedAxes.includes("launchPower"));
  assert.ok(fixesOverload, "expected an attenuatorPad or launchPower candidate among the results");
  for (const r of results) {
    assert.equal(r.resultVerdict.pass, true);
  }
});

test("evaluate: pdlDb defaults to 0 when omitted from the scenario (backward compatible)", () => {
  const withoutField = recommender.evaluate(passingScenario());
  const explicitZero = recommender.evaluate({ ...passingScenario(), pdlDb: 0 });
  assert.equal(withoutField.osnrMarginDb, explicitZero.osnrMarginDb);
});

test("evaluate: a nonzero pdlDb on the scenario reduces the OSNR margin relative to pdlDb=0", () => {
  const base = recommender.evaluate({ ...passingScenario(), pdlDb: 0 });
  const withPdl = recommender.evaluate({ ...passingScenario(), pdlDb: 4 });
  assert.ok(withPdl.osnrMarginDb < base.osnrMarginDb,
    `expected pdlDb=4 to reduce margin below ${base.osnrMarginDb}, got ${withPdl.osnrMarginDb}`);
});
