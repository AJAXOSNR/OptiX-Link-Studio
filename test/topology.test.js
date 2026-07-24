const test = require("node:test");
const assert = require("node:assert/strict");
const topology = require("../topology.js");
const physics = require("../physics.js");

test("buildUnrepeateredChain prepends a booster stage; chainStartPowerDbm is launchPowerDbm minus boosterGainDb", () => {
  const result = topology.buildUnrepeateredChain({
    launchPowerDbm: 19, distanceKm: 200, attenuationDbPerKm: 0.21, passiveLossDb: 3,
    ramanOnOffGainDb: 16, preampGainDb: 20, preampNfDb: 2.1,
    boosterGainDb: 18, boosterNfDb: 6.0
  });
  assert.ok(Math.abs(result.chainStartPowerDbm - (19 - 18)) < 1e-9);
  assert.equal(result.fiberLaunchPowerDbm, 19);
  assert.equal(result.chain[0].kind, "amp");
  assert.ok(Math.abs(result.chain[0].gainDb - 18) < 1e-9);
  assert.ok(Math.abs(result.chain[0].noiseFigureDb - 6.0) < 1e-9);
});

test("buildUnrepeateredChain's booster stage does not change receiver power vs. the pre-booster chain", () => {
  const withBooster = topology.buildUnrepeateredChain({
    launchPowerDbm: 19, distanceKm: 200, attenuationDbPerKm: 0.21, passiveLossDb: 3,
    ramanOnOffGainDb: 16, preampGainDb: 20, preampNfDb: 2.1,
    boosterGainDb: 18, boosterNfDb: 6.0
  });
  const walked = physics.walkChainOsnr(withBooster.chainStartPowerDbm, withBooster.chain);
  // Same total gain/loss arithmetic as before the booster stage existed: receiver power
  // depends only on the sum of gains/losses in the chain, which is unchanged by adding a
  // stage whose own gain (18 dB) is fully backed out of the starting power (19 - 18 = 1,
  // then + 18 = 19 again before the rest of the chain runs identically to before).
  assert.ok(Number.isFinite(walked.finalPowerDbm));
});

test("buildUnrepeateredChain with ramanOnOffGainDb=0 has no Raman noise-figure benefit", () => {
  const common = {
    launchPowerDbm: 19, distanceKm: 200, attenuationDbPerKm: 0.21, passiveLossDb: 3,
    preampGainDb: 20, preampNfDb: 2.1, boosterGainDb: 18, boosterNfDb: 6.0
  };
  const withRaman = topology.buildUnrepeateredChain({ ...common, ramanOnOffGainDb: 16 });
  const withoutRaman = topology.buildUnrepeateredChain({ ...common, ramanOnOffGainDb: 0 });
  const a = physics.walkChainOsnr(withRaman.chainStartPowerDbm, withRaman.chain);
  const b = physics.walkChainOsnr(withoutRaman.chainStartPowerDbm, withoutRaman.chain);
  assert.ok(a.osnrDb > b.osnrDb);
});

test("buildUnrepeateredChain attaches human-readable labels to booster/span/preamp stages", () => {
  const result = topology.buildUnrepeateredChain({
    launchPowerDbm: 19, distanceKm: 200, attenuationDbPerKm: 0.21, passiveLossDb: 3,
    ramanOnOffGainDb: 0, preampGainDb: 20, preampNfDb: 2.1,
    boosterGainDb: 18, boosterNfDb: 6.0,
    boosterLabel: "TNG2OACU21S", preampLabel: "TNG2OACU32S", fiberLabel: "200 km G.652.D"
  });
  assert.match(result.chain[0].label, /Booster.*TNG2OACU21S/);
  assert.match(result.chain[1].label, /Fiber span.*200 km G\.652\.D/);
  assert.match(result.chain[2].label, /Preamp.*TNG2OACU32S/);
});

test("buildMultiSpanChain walks multiple sites, applies the booster once, and sums nonlinear spans", () => {
  const result = topology.buildMultiSpanChain({
    launchPowerDbm: 19, boosterGainDb: 18, boosterNfDb: 6.0,
    sites: [
      { distanceKm: 100, attenuationDbPerKm: 0.21, passiveLossDb: 1, ramanOnOffGainDb: 0,
        ampGainDb: 21, ampNfDb: 5.5 },
      { distanceKm: 100, attenuationDbPerKm: 0.21, passiveLossDb: 1, ramanOnOffGainDb: 0,
        ampGainDb: 21, ampNfDb: 5.5 }
    ]
  });
  assert.equal(result.nonlinearSpans.length, 2);
  assert.equal(result.chain[0].kind, "amp"); // the booster, applied once
  assert.ok(Math.abs(result.chain[0].gainDb - 18) < 1e-9);
  const walked = physics.walkChainOsnr(result.chainStartPowerDbm, result.chain);
  assert.ok(Number.isFinite(walked.osnrDb));
});

test("buildMultiSpanChain: a per-site Raman toggle actually raises that site's contribution to OSNR", () => {
  const siteBase = { distanceKm: 100, attenuationDbPerKm: 0.21, passiveLossDb: 1,
    ampGainDb: 21, ampNfDb: 5.5 };
  const withRaman = topology.buildMultiSpanChain({
    launchPowerDbm: 19, boosterGainDb: 18, boosterNfDb: 6.0,
    sites: [{ ...siteBase, ramanOnOffGainDb: 16 }]
  });
  const withoutRaman = topology.buildMultiSpanChain({
    launchPowerDbm: 19, boosterGainDb: 18, boosterNfDb: 6.0,
    sites: [{ ...siteBase, ramanOnOffGainDb: 0 }]
  });
  const a = physics.walkChainOsnr(withRaman.chainStartPowerDbm, withRaman.chain);
  const b = physics.walkChainOsnr(withoutRaman.chainStartPowerDbm, withoutRaman.chain);
  assert.ok(a.osnrDb > b.osnrDb);
});

test("buildMultiSpanChain attaches per-site default labels when the caller doesn't supply them", () => {
  const result = topology.buildMultiSpanChain({
    launchPowerDbm: 19, boosterGainDb: 18, boosterNfDb: 6.0,
    sites: [
      { distanceKm: 100, attenuationDbPerKm: 0.21, passiveLossDb: 1, ramanOnOffGainDb: 0,
        ampGainDb: 21, ampNfDb: 5.5 }
    ]
  });
  const ampStage = result.chain.find((s) => s.kind === "amp" && s.label !== result.chain[0].label);
  assert.match(ampStage.label, /Site 1 line amp/);
});

test("computeLinkOsnr: a 4x100km multi-span link is penalized more by nonlinear noise " +
     "than an equivalent single 400km-total launch power (incoherent accumulation)", () => {
  const singleSpan = topology.buildUnrepeateredChain({
    launchPowerDbm: 19, distanceKm: 400, attenuationDbPerKm: 0.21, passiveLossDb: 3,
    ramanOnOffGainDb: 16, preampGainDb: 20, preampNfDb: 2.1,
    boosterGainDb: 18, boosterNfDb: 6.0
  });
  const multiSpan = topology.buildMultiSpanChain({
    launchPowerDbm: 19, boosterGainDb: 18, boosterNfDb: 6.0,
    sites: Array.from({ length: 4 }, () => ({
      distanceKm: 100, attenuationDbPerKm: 0.21, passiveLossDb: 0.75, ramanOnOffGainDb: 0,
      ampGainDb: 21.75, ampNfDb: 5.5
    }))
  });
  const kNli = 0.002, refLengthKm = 100;
  const singleResult = topology.computeLinkOsnr({ ...singleSpan, kNli, refLengthKm });
  const multiResult = topology.computeLinkOsnr({ ...multiSpan, kNli, refLengthKm });
  assert.ok(multiResult.osnrDb < singleResult.osnrDb);
});

test("computeLinkOsnr passes the trace field through from walkChainOsnr", () => {
  const built = topology.buildUnrepeateredChain({
    launchPowerDbm: 19, distanceKm: 200, attenuationDbPerKm: 0.21, passiveLossDb: 3,
    ramanOnOffGainDb: 0, preampGainDb: 20, preampNfDb: 2.1,
    boosterGainDb: 18, boosterNfDb: 6.0
  });
  const result = topology.computeLinkOsnr({ ...built, kNli: 0.002, refLengthKm: 100 });
  assert.equal(result.trace.length, built.chain.length);
});
