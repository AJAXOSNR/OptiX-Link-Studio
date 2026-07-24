(function (root, factory) {
  if (typeof module === "object" && module.exports) {
    module.exports = factory(require("./data/catalog.js"), require("./physics.js"), require("./topology.js"));
  } else {
    root.OLS = root.OLS || {};
    root.OLS.recommender = factory(root.OLS.catalog, root.OLS.physics, root.OLS.topology);
  }
})(typeof window !== "undefined" ? window : globalThis, function (catalog, physics, topology) {
  "use strict";

  const EFFORT_BY_AXIS = {
    launchPower: "Low", attenuatorPad: "Low", modulation: "Low", raman: "Low",
    passiveLoss: "Medium", board: "Medium", preampModule: "Medium", boosterModule: "Medium",
    fiber: "High"
  };
  const EFFORT_RANK = { Low: 0, Medium: 1, High: 2 };

  function effortForAxes(changedAxes) {
    let maxRank = 0;
    for (const axis of changedAxes) {
      const rank = EFFORT_RANK[EFFORT_BY_AXIS[axis] ?? "Medium"];
      if (rank > maxRank) maxRank = rank;
    }
    return Object.keys(EFFORT_RANK).find((level) => EFFORT_RANK[level] === maxRank);
  }

  function evaluate(scenario) {
    const platform = catalog.platforms[scenario.platformId];
    const board = platform.lines.find((b) => b.id === scenario.boardId);
    const boosterModule = platform.amplifierModules.find((m) => m.id === scenario.boosterModuleId);
    const preampModule = platform.amplifierModules.find((m) => m.id === scenario.preampModuleId);
    const fiber = catalog.fiberTypes[scenario.fiberTypeId];

    const built = topology.buildUnrepeateredChain({
      launchPowerDbm: scenario.launchPowerDbm,
      distanceKm: scenario.distanceKm,
      attenuationDbPerKm: scenario.attenuationDbPerKm,
      passiveLossDb: scenario.passiveLossDb,
      ramanOnOffGainDb: scenario.ramanEnabled ? scenario.ramanOnOffGainDb : 0,
      preampGainDb: scenario.preampGainDb,
      preampNfDb: preampModule.nfDb,
      boosterGainDb: scenario.boosterGainDb,
      boosterNfDb: boosterModule.nfDb
    });
    const linkResult = topology.computeLinkOsnr({
      ...built, kNli: fiber.nonlinearCoeffPerWKm * catalog.NLI_SCALING_FACTOR, refLengthKm: 100
    });
    const requiredOsnrDb = physics.requiredOsnrDb({
      boardOsnrRequiredDb: board.osnrRequiredDb[scenario.rate],
      implPenaltyDb: board.implPenaltyDb,
      modulation: scenario.modulation,
      pdlDb: scenario.pdlDb || 0
    });
    // A fixed attenuator pad before the receiver reduces receiver input power without
    // touching OSNR (a passive pad attenuates signal and already-injected ASE noise
    // equally) -- modeled here as a post-hoc adjustment rather than a new chain stage,
    // since it only affects the power-margin side of the verdict, never the OSNR side.
    const receiverInputDbm = linkResult.receiverInputDbm - (scenario.attenuatorPadDb || 0);
    return physics.verdict({
      estimatedOsnrDb: linkResult.osnrDb,
      requiredOsnrDb,
      designMarginDb: scenario.designMarginDb,
      receiverInputDbm,
      rxSensitivityDbm: board.rxSensitivityDbm,
      rxOverloadDbm: board.rxOverloadDbm
    });
  }

  function candidateAxes(scenario) {
    const platform = catalog.platforms[scenario.platformId];
    const candidates = [];

    for (const board of platform.lines) {
      if (board.id !== scenario.boardId && board.rates.includes(scenario.rate) && board.formats.includes(scenario.modulation)) {
        candidates.push({ changedAxes: ["board"], scenario: { ...scenario, boardId: board.id },
          description: `Switch line board to ${board.name}` });
      }
    }
    for (const module of platform.amplifierModules) {
      if (module.id !== scenario.preampModuleId) {
        candidates.push({ changedAxes: ["preampModule"],
          scenario: { ...scenario, preampModuleId: module.id, preampGainDb: module.defaultGainDb },
          description: `Switch preamp/line module to ${module.name}` });
      }
      if (module.id !== scenario.boosterModuleId) {
        candidates.push({ changedAxes: ["boosterModule"],
          scenario: { ...scenario, boosterModuleId: module.id, boosterGainDb: module.defaultGainDb },
          description: `Switch booster module to ${module.name}` });
      }
    }
    candidates.push({ changedAxes: ["raman"],
      scenario: { ...scenario, ramanEnabled: !scenario.ramanEnabled,
        ramanOnOffGainDb: scenario.ramanEnabled ? 0 : (scenario.ramanOnOffGainDb || 16) },
      description: scenario.ramanEnabled ? "Disable Raman assistance" : "Enable Raman assistance" });
    const board = platform.lines.find((b) => b.id === scenario.boardId);
    for (const mod of board.formats) {
      if (mod !== scenario.modulation) {
        candidates.push({ changedAxes: ["modulation"], scenario: { ...scenario, modulation: mod },
          description: `Switch modulation to ${mod}` });
      }
    }
    for (const fiberId of Object.keys(catalog.fiberTypes)) {
      if (fiberId !== scenario.fiberTypeId) {
        const fiber = catalog.fiberTypes[fiberId];
        candidates.push({ changedAxes: ["fiber"],
          scenario: { ...scenario, fiberTypeId: fiberId, attenuationDbPerKm: fiber.attenuationRangeDbPerKm[0] },
          description: `Switch fiber to ${fiber.name}` });
      }
    }
    for (const deltaDbm of [1, 2, -1, -2, -3, -5, -8]) {
      const newLaunchPowerDbm = scenario.launchPowerDbm + deltaDbm;
      if (newLaunchPowerDbm < 0) continue;
      candidates.push({ changedAxes: ["launchPower"],
        scenario: { ...scenario, launchPowerDbm: newLaunchPowerDbm },
        description: deltaDbm > 0
          ? `Increase launch power by ${deltaDbm} dB`
          : `Reduce launch power by ${Math.abs(deltaDbm)} dB` });
    }
    for (const deltaDb of [1, 1.5]) {
      if (scenario.passiveLossDb - deltaDb >= 0) {
        candidates.push({ changedAxes: ["passiveLoss"],
          scenario: { ...scenario, passiveLossDb: scenario.passiveLossDb - deltaDb },
          description: `Reduce splice/connector loss by ${deltaDb} dB (re-splice the route)` });
      }
    }
    // A fixed attenuator pad is a real, low-cost mitigation for receiver overload -- a
    // condition an over-provisioned architecture on a comparatively short/low-loss span
    // can genuinely produce (see Task 6/8's calibration revision note). Without this lever,
    // an overload finding would have no fix path in the modeled catalog even though real
    // engineering practice resolves it trivially.
    for (const padDb of [2, 4, 6, 8, 10]) {
      candidates.push({ changedAxes: ["attenuatorPad"],
        scenario: { ...scenario, attenuatorPadDb: (scenario.attenuatorPadDb || 0) + padDb },
        description: `Add a ${padDb} dB fixed attenuator pad before the receiver` });
    }
    // one high-value two-axis combo: best-reach board + Raman assistance together
    const reachBoard = platform.lines.find((b) => b.formats.includes("QPSK") && b.rates.includes(scenario.rate));
    if (reachBoard && (reachBoard.id !== scenario.boardId || !scenario.ramanEnabled)) {
      const changedAxes = ["board", "raman"];
      if (scenario.modulation !== "QPSK") changedAxes.push("modulation");
      candidates.push({ changedAxes,
        scenario: { ...scenario, boardId: reachBoard.id, modulation: "QPSK", ramanEnabled: true,
          ramanOnOffGainDb: scenario.ramanOnOffGainDb || 16 },
        description: `Switch to ${reachBoard.name} + QPSK + Raman-assisted amplification` });
    }

    return candidates;
  }

  function findImprovements(scenario) {
    const results = candidateAxes(scenario)
      .map((c) => {
        let verdict;
        try {
          verdict = evaluate(c.scenario);
        } catch (e) {
          return null;
        }
        return { changedAxes: c.changedAxes, description: c.description, resultVerdict: verdict,
          deltaMarginDb: Math.min(verdict.osnrMarginDb, verdict.powerMarginDb),
          effort: effortForAxes(c.changedAxes) };
      })
      .filter((r) => r && r.resultVerdict.pass);

    results.sort((a, b) => {
      if (a.changedAxes.length !== b.changedAxes.length) return a.changedAxes.length - b.changedAxes.length;
      return b.deltaMarginDb - a.deltaMarginDb;
    });

    return results.slice(0, 4);
  }

  return { findImprovements, evaluate };
});
