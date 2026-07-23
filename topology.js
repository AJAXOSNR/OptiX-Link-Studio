(function (root, factory) {
  if (typeof module === "object" && module.exports) {
    module.exports = factory(require("./physics.js"));
  } else {
    root.OLS = root.OLS || {};
    root.OLS.topology = factory(root.OLS.physics);
  }
})(typeof window !== "undefined" ? window : globalThis, function (physics) {
  "use strict";

  function buildUnrepeateredChain(inputs) {
    const {
      launchPowerDbm, distanceKm, attenuationDbPerKm, passiveLossDb, ramanOnOffGainDb,
      preampGainDb, preampNfDb,
      kRaman = physics.DEFAULT_RAMAN_K, ramanFloorDb = physics.DEFAULT_RAMAN_NF_FLOOR_DB
    } = inputs;

    const chain = [];
    if (ramanOnOffGainDb > 0) {
      chain.push(...physics.buildRamanSpanStages(
        distanceKm, attenuationDbPerKm, passiveLossDb, ramanOnOffGainDb, kRaman, ramanFloorDb));
    } else {
      chain.push({ kind: "loss", lossDb: physics.spanLossDb(distanceKm, attenuationDbPerKm) + passiveLossDb });
    }
    chain.push({ kind: "amp", gainDb: preampGainDb, noiseFigureDb: preampNfDb });

    return {
      launchPowerDbm,
      chain,
      nonlinearSpans: [{ distanceKm, attenuationDbPerKm }]
    };
  }

  function buildMultiSpanChain(inputs) {
    const { launchPowerDbm, sites } = inputs;
    const chain = [];
    const nonlinearSpans = [];

    for (const site of sites) {
      const kRaman = site.kRaman ?? physics.DEFAULT_RAMAN_K;
      const ramanFloorDb = site.ramanFloorDb ?? physics.DEFAULT_RAMAN_NF_FLOOR_DB;
      if (site.ramanOnOffGainDb > 0) {
        chain.push(...physics.buildRamanSpanStages(
          site.distanceKm, site.attenuationDbPerKm, site.passiveLossDb,
          site.ramanOnOffGainDb, kRaman, ramanFloorDb));
      } else {
        chain.push({
          kind: "loss",
          lossDb: physics.spanLossDb(site.distanceKm, site.attenuationDbPerKm) + site.passiveLossDb
        });
      }
      chain.push({ kind: "amp", gainDb: site.ampGainDb, noiseFigureDb: site.ampNfDb });
      nonlinearSpans.push({ distanceKm: site.distanceKm, attenuationDbPerKm: site.attenuationDbPerKm });
    }

    return { launchPowerDbm, chain, nonlinearSpans };
  }

  // Nonlinear penalty per span uses the transmitter launch power as a stand-in for the
  // power arriving at each span's start. This assumes per-span launch power is kept
  // roughly uniform by design (standard operational practice -- inline amps are normally
  // operated to restore power to a similar target per span), which is exactly why
  // nonlinear penalty is manageable in real systems. Documented simplification, not hidden.
  function computeLinkOsnr({ launchPowerDbm, chain, nonlinearSpans, kNli, refLengthKm }) {
    const chainResult = physics.walkChainOsnr(launchPowerDbm, chain);
    const nonlinearDbValues = nonlinearSpans.map((span) => {
      const effLengthKm = physics.effectiveLengthKm(span.distanceKm, span.attenuationDbPerKm);
      return physics.nonlinearSnrDb(launchPowerDbm, kNli, effLengthKm, refLengthKm);
    });
    const allDbValues = [...chainResult.stageOsnrValues, ...nonlinearDbValues];
    return {
      receiverInputDbm: chainResult.finalPowerDbm,
      osnrDb: physics.combineOsnrDb(allDbValues)
    };
  }

  return { buildUnrepeateredChain, buildMultiSpanChain, computeLinkOsnr };
});
