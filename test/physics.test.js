const test = require("node:test");
const assert = require("node:assert/strict");
const physics = require("../physics.js");

test("K_ASE_DB is derived from first principles and lands near the textbook ~58 dB value", () => {
  assert.ok(physics.K_ASE_DB > 57 && physics.K_ASE_DB < 59,
    `expected K_ASE_DB in (57, 59), got ${physics.K_ASE_DB}`);
});

test("dbToLinear/linearToDb round-trip", () => {
  assert.ok(Math.abs(physics.linearToDb(physics.dbToLinear(13.7)) - 13.7) < 1e-9);
});

test("dbmToMw/mwToDbm round-trip", () => {
  assert.ok(Math.abs(physics.mwToDbm(physics.dbmToMw(-4.2)) - (-4.2)) < 1e-9);
});

test("dbToLinear(0) is 1, dbToLinear(10) is 10", () => {
  assert.ok(Math.abs(physics.dbToLinear(0) - 1) < 1e-9);
  assert.ok(Math.abs(physics.dbToLinear(10) - 10) < 1e-9);
});

test("spanLossDb multiplies distance by attenuation", () => {
  assert.ok(Math.abs(physics.spanLossDb(200, 0.21) - 42) < 1e-9);
});

test("effectiveLengthKm is less than physical length and approaches 1/alpha for long spans", () => {
  const leff = physics.effectiveLengthKm(200, 0.21);
  assert.ok(leff > 0 && leff < 200);
  const alphaNp = 0.21 * Math.log(10) / 10;
  assert.ok(Math.abs(leff - 1 / alphaNp) < 0.5, `expected leff near 1/alpha=${1 / alphaNp}, got ${leff}`);
});

test("stageOsnrDb: higher input power and lower NF both raise OSNR", () => {
  const base = physics.stageOsnrDb(-10, 5);
  assert.ok(physics.stageOsnrDb(-5, 5) > base);
  assert.ok(physics.stageOsnrDb(-10, 3) > base);
});

test("combineOsnrDb of a single value returns that value", () => {
  assert.ok(Math.abs(physics.combineOsnrDb([20]) - 20) < 1e-9);
});

test("combineOsnrDb of two equal OSNR values is 3.01 dB lower (halved linear OSNR)", () => {
  const combined = physics.combineOsnrDb([20, 20]);
  assert.ok(Math.abs(combined - (20 - 10 * Math.log10(2))) < 1e-9);
});

test("walkChainOsnr on N identical repeated spans reduces to the textbook formula: " +
     "OSNR = K_ASE + P_out - L - NF - 10*log10(N)", () => {
  const N = 4, L = 20, NF = 5, Pout = 2;
  const chain = [];
  for (let i = 0; i < N; i++) {
    chain.push({ kind: "loss", lossDb: L });
    chain.push({ kind: "amp", gainDb: L, noiseFigureDb: NF }); // amp restores power exactly
  }
  const result = physics.walkChainOsnr(Pout, chain);
  const expected = physics.K_ASE_DB + Pout - L - NF - 10 * Math.log10(N);
  assert.ok(Math.abs(result.osnrDb - expected) < 1e-6,
    `expected ${expected}, got ${result.osnrDb}`);
  assert.ok(Math.abs(result.finalPowerDbm - Pout) < 1e-9); // amps restore power each time
});

test("walkChainOsnr: a pure loss stage (no amp) contributes no noise, only attenuates power", () => {
  const result = physics.walkChainOsnr(10, [{ kind: "loss", lossDb: 6 }]);
  assert.ok(Math.abs(result.finalPowerDbm - 4) < 1e-9);
  assert.deepEqual(result.stageOsnrValues, []);
  assert.equal(result.osnrDb, Infinity); // no amplifier ever added noise
});

test("walkChainOsnr's trace has one entry per chain stage, with before/after power and label passed through", () => {
  const chain = [
    { kind: "loss", lossDb: 6, label: "Fiber span (30 km)" },
    { kind: "amp", gainDb: 20, noiseFigureDb: 5, label: "Preamp" }
  ];
  const result = physics.walkChainOsnr(10, chain);
  assert.equal(result.trace.length, 2);
  assert.equal(result.trace[0].label, "Fiber span (30 km)");
  assert.equal(result.trace[0].kind, "loss");
  assert.ok(Math.abs(result.trace[0].powerBeforeDbm - 10) < 1e-9);
  assert.ok(Math.abs(result.trace[0].powerAfterDbm - 4) < 1e-9);
  assert.equal(result.trace[0].stageOsnrDb, null);
  assert.equal(result.trace[1].label, "Preamp");
  assert.ok(Math.abs(result.trace[1].powerBeforeDbm - 4) < 1e-9);
  assert.ok(Math.abs(result.trace[1].powerAfterDbm - 24) < 1e-9);
  assert.ok(Math.abs(result.trace[1].stageOsnrDb - physics.stageOsnrDb(4, 5)) < 1e-9);
});

test("walkChainOsnr's trace is additive -- existing return fields are unaffected", () => {
  const result = physics.walkChainOsnr(10, [{ kind: "loss", lossDb: 6 }]);
  assert.ok(Math.abs(result.finalPowerDbm - 4) < 1e-9);
  assert.deepEqual(result.stageOsnrValues, []);
  assert.equal(result.osnrDb, Infinity);
});

test("ramanEffectiveNoiseFigureDb: more on/off gain gives a lower (better) effective NF, floored", () => {
  const noRaman = physics.ramanEffectiveNoiseFigureDb(30, 0, 1, -1);
  const withRaman = physics.ramanEffectiveNoiseFigureDb(30, 16, 1, -1);
  assert.ok(withRaman < noRaman);
  const extreme = physics.ramanEffectiveNoiseFigureDb(30, 100, 1, -1);
  assert.equal(extreme, -1); // floored, never implies unphysical noiseless amplification
});

test("buildRamanSpanStages: without Raman, the amp stage's NF equals the plain span loss", () => {
  const stages = physics.buildRamanSpanStages(200, 0.21, 3, 0, 1, -1);
  assert.equal(stages.length, 2);
  assert.equal(stages[0].kind, "amp");
  assert.ok(Math.abs(stages[0].gainDb - 0) < 1e-9);
  assert.ok(Math.abs(stages[0].noiseFigureDb - (200 * 0.21 + 3)) < 1e-9);
  assert.equal(stages[1].kind, "loss");
  assert.ok(Math.abs(stages[1].lossDb - (200 * 0.21 + 3)) < 1e-9); // no gain to net out
});

test("buildRamanSpanStages: with Raman, net loss stage is reduced by the on/off gain", () => {
  const stages = physics.buildRamanSpanStages(200, 0.21, 3, 16, 1, -1);
  const spanLoss = 200 * 0.21 + 3;
  assert.ok(Math.abs(stages[1].lossDb - (spanLoss - 16)) < 1e-9);
  assert.ok(stages[0].noiseFigureDb < spanLoss); // Raman improved the effective NF
});

test("Raman-assisted span through walkChainOsnr beats an unassisted span of the same distance", () => {
  const withRaman = physics.buildRamanSpanStages(200, 0.21, 3, 16, 1, -1)
    .concat([{ kind: "amp", gainDb: 20, noiseFigureDb: 5 }]);
  const withoutRaman = physics.buildRamanSpanStages(200, 0.21, 3, 0, 1, -1)
    .concat([{ kind: "amp", gainDb: 20, noiseFigureDb: 5 }]);
  const a = physics.walkChainOsnr(19, withRaman);
  const b = physics.walkChainOsnr(19, withoutRaman);
  assert.ok(a.osnrDb > b.osnrDb);
});

test("nonlinearSnrDb degrades as P^-2 (the corrected exponent), not P^-3", () => {
  const kNli = 0.002, leff = 80, lref = 100;
  const snrAt10dBm = physics.nonlinearSnrDb(10, kNli, leff, lref);
  const snrAt13dBm = physics.nonlinearSnrDb(13, kNli, leff, lref); // +3 dB launch power
  // SNR = P/(k*P^3) = 1/(k*P^2) -> a +3dB (2x linear) power increase should drop SNR by
  // ~2*3.01 = ~6.02 dB (P^-2), NOT ~3*3.01 = ~9.03 dB (the wrong P^-3 the design review caught).
  const drop = snrAt10dBm - snrAt13dBm;
  assert.ok(Math.abs(drop - 6.02) < 0.05, `expected ~6.02 dB drop (P^-2 law), got ${drop}`);
});

test("nonlinearSnrDb: longer effective length gives lower (worse) SNR", () => {
  const a = physics.nonlinearSnrDb(15, 0.002, 40, 100);
  const b = physics.nonlinearSnrDb(15, 0.002, 80, 100);
  assert.ok(b < a);
});

test("nonlinearSnrDb: higher kNli (more nonlinear fiber) gives lower SNR", () => {
  const a = physics.nonlinearSnrDb(15, 0.001, 80, 100);
  const b = physics.nonlinearSnrDb(15, 0.004, 80, 100);
  assert.ok(b < a);
});

test("requiredOsnrDb adds modulation penalty on top of board OSNR + implementation penalty", () => {
  const qpsk = physics.requiredOsnrDb({ boardOsnrRequiredDb: 15.2, implPenaltyDb: 2.3, modulation: "QPSK" });
  const qam16 = physics.requiredOsnrDb({ boardOsnrRequiredDb: 15.2, implPenaltyDb: 2.3, modulation: "16QAM" });
  assert.ok(Math.abs(qpsk - 17.5) < 1e-9);
  assert.ok(qam16 > qpsk);
});

test("pdlPenaltyDb(0) contributes no penalty", () => {
  assert.equal(physics.pdlPenaltyDb(0), 0);
});

test("pdlPenaltyDb scales with the conservative planning fraction of the worst-case bound", () => {
  // Worst-case bound is physically exact: penalty == PDL(dB) dB-for-dB, since in that
  // alignment all signal power sits on the lossy axis while the noise floor is unaffected.
  const worstCase = physics.pdlPenaltyDb(4, 1);
  assert.ok(Math.abs(worstCase - 4) < 1e-9);
  // Default planning fraction is a documented conservative estimate, not the full worst case.
  const planning = physics.pdlPenaltyDb(4);
  assert.ok(planning > 0 && planning < worstCase);
});

test("requiredOsnrDb: pdlDb defaults to 0, matching prior (pre-PDL) behavior exactly", () => {
  const withoutArg = physics.requiredOsnrDb({ boardOsnrRequiredDb: 15.2, implPenaltyDb: 2.3, modulation: "QPSK" });
  const explicitZero = physics.requiredOsnrDb({ boardOsnrRequiredDb: 15.2, implPenaltyDb: 2.3, modulation: "QPSK", pdlDb: 0 });
  assert.equal(withoutArg, explicitZero);
});

test("requiredOsnrDb: nonzero pdlDb raises the required OSNR above the no-PDL case", () => {
  const noPdl = physics.requiredOsnrDb({ boardOsnrRequiredDb: 15.2, implPenaltyDb: 2.3, modulation: "QPSK" });
  const withPdl = physics.requiredOsnrDb({ boardOsnrRequiredDb: 15.2, implPenaltyDb: 2.3, modulation: "QPSK", pdlDb: 4 });
  assert.ok(withPdl > noPdl);
  assert.ok(Math.abs((withPdl - noPdl) - physics.pdlPenaltyDb(4)) < 1e-9);
});

test("verdict: PASS requires both margins non-negative with the full design margin intact", () => {
  const v = physics.verdict({
    estimatedOsnrDb: 20, requiredOsnrDb: 15, designMarginDb: 3,
    receiverInputDbm: -10, rxSensitivityDbm: -18, rxOverloadDbm: 2
  });
  assert.equal(v.pass, true);
  assert.ok(Math.abs(v.osnrMarginDb - 2) < 1e-9); // 20 - 15 - 3
});

test("verdict: FAILs on thin OSNR margin even if power margin is healthy", () => {
  const v = physics.verdict({
    estimatedOsnrDb: 17, requiredOsnrDb: 15, designMarginDb: 3,
    receiverInputDbm: -10, rxSensitivityDbm: -18, rxOverloadDbm: 2
  });
  assert.equal(v.pass, false); // osnrMargin = 17-15-3 = -1
  assert.equal(v.bindingConstraint, "osnr");
});

test("verdict: FAILs when receiver power is outside the board's real sensitivity/overload range", () => {
  const v = physics.verdict({
    estimatedOsnrDb: 25, requiredOsnrDb: 15, designMarginDb: 3,
    receiverInputDbm: -20, rxSensitivityDbm: -18, rxOverloadDbm: 2
  });
  assert.equal(v.pass, false);
  assert.equal(v.bindingConstraint, "power");
});

test("verdict: FAILs on receiver overload (too much power), not just too little", () => {
  const v = physics.verdict({
    estimatedOsnrDb: 25, requiredOsnrDb: 15, designMarginDb: 3,
    receiverInputDbm: 5, rxSensitivityDbm: -18, rxOverloadDbm: 2
  });
  assert.equal(v.pass, false);
  assert.equal(v.bindingConstraint, "power");
});
