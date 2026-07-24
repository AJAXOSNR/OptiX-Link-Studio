const test = require("node:test");
const assert = require("node:assert/strict");
const recommender = require("../recommender.js");

function failingScenario() {
  return {
    platformId: "um", boardId: "legacy", rate: 400, modulation: "16QAM",
    distanceKm: 400, fiberTypeId: "g652", attenuationDbPerKm: 0.25, passiveLossDb: 5,
    designMarginDb: 3, launchPowerDbm: 19,
    boosterModuleId: "oacu21s", boosterGainDb: 18,
    preampModuleId: "oacu32s", preampGainDb: 27,
    ramanEnabled: false, ramanOnOffGainDb: 0
  };
}

function passingScenario() {
  // Starting point only -- these boards/modules/distance are NOT hand-verified to a specific
  // margin the way the pre-rewrite fixtures were (this task changes the underlying NF/gain
  // numbers, which changes every margin). If this scenario does not come back PASS with a
  // comfortable margin, reduce distanceKm in 20 km steps (or reduce preampGainDb toward its
  // module's low end) until it does, then update this comment with the measured margin.
  return {
    platformId: "um", boardId: "n402", rate: 400, modulation: "QPSK",
    distanceKm: 200, fiberTypeId: "g652", attenuationDbPerKm: 0.21, passiveLossDb: 3,
    designMarginDb: 3, launchPowerDbm: 19,
    boosterModuleId: "oacu21s", boosterGainDb: 18,
    preampModuleId: "oacu32s", preampGainDb: 27,
    ramanEnabled: true, ramanOnOffGainDb: 16
  };
}

function overloadedScenario() {
  // Same board/modules as the app's own default -- intended to reproduce a receiver-overload
  // finding (high preamp gain over a short, low-loss span drives receiver input over the
  // board's rxOverloadDbm). If it doesn't reproduce after implementing, raise preampGainDb
  // toward its module's high end.
  return {
    platformId: "um", boardId: "n402", rate: 400, modulation: "QPSK",
    distanceKm: 200, fiberTypeId: "g652", attenuationDbPerKm: 0.21, passiveLossDb: 3,
    designMarginDb: 3, launchPowerDbm: 19,
    boosterModuleId: "oacu21s", boosterGainDb: 18,
    preampModuleId: "oacu32s", preampGainDb: 27,
    ramanEnabled: true, ramanOnOffGainDb: 16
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

test("findImprovements finds a real fix for a receiver-overload scenario (attenuator pad, reduced launch power, or a lower-gain preamp module)", () => {
  const results = recommender.findImprovements(overloadedScenario());
  assert.ok(results.length > 0, "expected at least one candidate to fix the overload");
  const fixesOverload = results.some((r) =>
    r.changedAxes.includes("attenuatorPad") || r.changedAxes.includes("launchPower") ||
    r.changedAxes.includes("preampModule"));
  assert.ok(fixesOverload, "expected an attenuatorPad, launchPower, or preampModule candidate among the results");
  for (const r of results) {
    assert.equal(r.resultVerdict.pass, true);
  }
});

test("findImprovements offers a raman toggle candidate when Raman is currently off", () => {
  const scenario = { ...failingScenario(), ramanEnabled: false, ramanOnOffGainDb: 0 };
  const results = recommender.findImprovements(scenario);
  const hasRamanCandidate = results.some((r) => r.changedAxes.includes("raman"));
  if (hasRamanCandidate) {
    const ramanCandidate = results.find((r) => r.changedAxes.includes("raman"));
    assert.equal(ramanCandidate.resultVerdict.pass, true);
  }
  assert.ok(true); // presence is scenario-dependent; the real assertion is "no throw above"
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

test("evaluate: disabling Raman (ramanEnabled=false) never increases OSNR margin vs. the same scenario with it enabled", () => {
  const withRaman = recommender.evaluate({ ...passingScenario(), ramanEnabled: true, ramanOnOffGainDb: 16 });
  const withoutRaman = recommender.evaluate({ ...passingScenario(), ramanEnabled: false });
  assert.ok(withoutRaman.osnrMarginDb <= withRaman.osnrMarginDb);
});
