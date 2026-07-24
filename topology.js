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
      preampGainDb, preampNfDb, boosterGainDb, boosterNfDb,
      boosterLabel = "Booster", preampLabel = "Preamp", fiberLabel = "Fiber span",
      kRaman = physics.DEFAULT_RAMAN_K, ramanFloorDb = physics.DEFAULT_RAMAN_NF_FLOOR_DB
    } = inputs;

    const chain = [
      { kind: "amp", gainDb: boosterGainDb, noiseFigureDb: boosterNfDb,
        label: `Booster (${boosterLabel})` }
    ];
    if (ramanOnOffGainDb > 0) {
      const [ramanStage, remainingLossStage] = physics.buildRamanSpanStages(
        distanceKm, attenuationDbPerKm, passiveLossDb, ramanOnOffGainDb, kRaman, ramanFloorDb);
      chain.push(
        { ...ramanStage, label: `Raman-assisted span (${fiberLabel})` },
        { ...remainingLossStage, label: `Residual span loss (${fiberLabel})` }
      );
    } else {
      chain.push({
        kind: "loss",
        lossDb: physics.spanLossDb(distanceKm, attenuationDbPerKm) + passiveLossDb,
        label: `Fiber span (${fiberLabel})`
      });
    }
    chain.push({ kind: "amp", gainDb: preampGainDb, noiseFigureDb: preampNfDb,
      label: `Preamp (${preampLabel})` });

    return {
      chainStartPowerDbm: launchPowerDbm - boosterGainDb,
      fiberLaunchPowerDbm: launchPowerDbm,
      chain,
      nonlinearSpans: [{ distanceKm, attenuationDbPerKm }]
    };
  }

  function buildMultiSpanChain(inputs) {
    const { launchPowerDbm, sites, boosterGainDb, boosterNfDb, boosterLabel = "Booster" } = inputs;
    const chain = [
      { kind: "amp", gainDb: boosterGainDb, noiseFigureDb: boosterNfDb,
        label: `Booster (${boosterLabel})` }
    ];
    const nonlinearSpans = [];

    sites.forEach((site, idx) => {
      const kRaman = site.kRaman ?? physics.DEFAULT_RAMAN_K;
      const ramanFloorDb = site.ramanFloorDb ?? physics.DEFAULT_RAMAN_NF_FLOOR_DB;
      const fiberLabel = site.fiberLabel || `Fiber span ${idx + 1}`;
      const ampLabel = site.ampLabel || `Site ${idx + 1} line amp`;
      if (site.ramanOnOffGainDb > 0) {
        const [ramanStage, remainingLossStage] = physics.buildRamanSpanStages(
          site.distanceKm, site.attenuationDbPerKm, site.passiveLossDb,
          site.ramanOnOffGainDb, kRaman, ramanFloorDb);
        chain.push(
          { ...ramanStage, label: `Raman-assisted span (${fiberLabel})` },
          { ...remainingLossStage, label: `Residual span loss (${fiberLabel})` }
        );
      } else {
        chain.push({
          kind: "loss",
          lossDb: physics.spanLossDb(site.distanceKm, site.attenuationDbPerKm) + site.passiveLossDb,
          label: `Fiber span (${fiberLabel})`
        });
      }
      chain.push({ kind: "amp", gainDb: site.ampGainDb, noiseFigureDb: site.ampNfDb, label: ampLabel });
      nonlinearSpans.push({ distanceKm: site.distanceKm, attenuationDbPerKm: site.attenuationDbPerKm });
    });

    return {
      chainStartPowerDbm: launchPowerDbm - boosterGainDb,
      fiberLaunchPowerDbm: launchPowerDbm,
      chain,
      nonlinearSpans
    };
  }

  // Nonlinear penalty per span uses fiberLaunchPowerDbm (the power actually entering the
  // fiber, post-booster) as a stand-in for the power arriving at each span's start -- NOT
  // chainStartPowerDbm (the pre-booster power), which would understate every span's nonlinear
  // penalty by exactly the booster's gain. For span 1 this is the real fiber-input power; for
  // later spans it's the same documented simplification as before (inline amps are assumed to
  // restore power to a similar target per span).
  function computeLinkOsnr({ chainStartPowerDbm, fiberLaunchPowerDbm, chain, nonlinearSpans, kNli, refLengthKm }) {
    const chainResult = physics.walkChainOsnr(chainStartPowerDbm, chain);
    const nonlinearDbValues = nonlinearSpans.map((span) => {
      const effLengthKm = physics.effectiveLengthKm(span.distanceKm, span.attenuationDbPerKm);
      return physics.nonlinearSnrDb(fiberLaunchPowerDbm, kNli, effLengthKm, refLengthKm);
    });
    const allDbValues = [...chainResult.stageOsnrValues, ...nonlinearDbValues];
    return {
      receiverInputDbm: chainResult.finalPowerDbm,
      osnrDb: physics.combineOsnrDb(allDbValues),
      trace: chainResult.trace
    };
  }

  return { buildUnrepeateredChain, buildMultiSpanChain, computeLinkOsnr };
});
