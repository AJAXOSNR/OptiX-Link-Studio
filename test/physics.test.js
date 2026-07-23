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
