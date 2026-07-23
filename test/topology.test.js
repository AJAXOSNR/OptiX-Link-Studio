const test = require("node:test");
const assert = require("node:assert/strict");
const topology = require("../topology.js");
const physics = require("../physics.js");

test("buildUnrepeateredChain produces a chain that walkChainOsnr can consume", () => {
  const result = topology.buildUnrepeateredChain({
    launchPowerDbm: 19, distanceKm: 200, attenuationDbPerKm: 0.21, passiveLossDb: 3,
    ramanOnOffGainDb: 16, preampGainDb: 20, preampNfDb: 2.1
  });
  const walked = physics.walkChainOsnr(result.launchPowerDbm, result.chain);
  assert.ok(Number.isFinite(walked.osnrDb));
  assert.equal(result.nonlinearSpans.length, 1);
  assert.equal(result.nonlinearSpans[0].distanceKm, 200);
});

test("buildUnrepeateredChain with ramanOnOffGainDb=0 has no Raman noise-figure benefit", () => {
  const withRaman = topology.buildUnrepeateredChain({
    launchPowerDbm: 19, distanceKm: 200, attenuationDbPerKm: 0.21, passiveLossDb: 3,
    ramanOnOffGainDb: 16, preampGainDb: 20, preampNfDb: 2.1
  });
  const withoutRaman = topology.buildUnrepeateredChain({
    launchPowerDbm: 19, distanceKm: 200, attenuationDbPerKm: 0.21, passiveLossDb: 3,
    ramanOnOffGainDb: 0, preampGainDb: 20, preampNfDb: 2.1
  });
  const a = physics.walkChainOsnr(withRaman.launchPowerDbm, withRaman.chain);
  const b = physics.walkChainOsnr(withoutRaman.launchPowerDbm, withoutRaman.chain);
  assert.ok(a.osnrDb > b.osnrDb);
});

test("buildMultiSpanChain walks multiple sites and sums nonlinear spans", () => {
  const result = topology.buildMultiSpanChain({
    launchPowerDbm: 19,
    sites: [
      { distanceKm: 100, attenuationDbPerKm: 0.21, passiveLossDb: 1, ramanOnOffGainDb: 0,
        ampGainDb: 21, ampNfDb: 5.5 },
      { distanceKm: 100, attenuationDbPerKm: 0.21, passiveLossDb: 1, ramanOnOffGainDb: 0,
        ampGainDb: 21, ampNfDb: 5.5 }
    ]
  });
  assert.equal(result.nonlinearSpans.length, 2);
  const walked = physics.walkChainOsnr(result.launchPowerDbm, result.chain);
  assert.ok(Number.isFinite(walked.osnrDb));
});

test("computeLinkOsnr: a 4x100km multi-span link is penalized more by nonlinear noise " +
     "than an equivalent single 400km-total launch power (incoherent accumulation)", () => {
  const singleSpan = topology.buildUnrepeateredChain({
    launchPowerDbm: 19, distanceKm: 400, attenuationDbPerKm: 0.21, passiveLossDb: 3,
    ramanOnOffGainDb: 16, preampGainDb: 20, preampNfDb: 2.1
  });
  const multiSpan = topology.buildMultiSpanChain({
    launchPowerDbm: 19,
    sites: Array.from({ length: 4 }, () => ({
      distanceKm: 100, attenuationDbPerKm: 0.21, passiveLossDb: 0.75, ramanOnOffGainDb: 0,
      ampGainDb: 21.75, ampNfDb: 5.5
    }))
  });
  const kNli = 0.002, refLengthKm = 100;
  const singleResult = topology.computeLinkOsnr({ ...singleSpan, kNli, refLengthKm });
  const multiResult = topology.computeLinkOsnr({ ...multiSpan, kNli, refLengthKm });
  // multi-span has 4 nonlinear contributions vs single-span's 1, at similar per-span power
  assert.ok(multiResult.osnrDb < singleResult.osnrDb);
});
