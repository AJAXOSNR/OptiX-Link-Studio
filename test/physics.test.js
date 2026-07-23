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
