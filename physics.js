(function (root, factory) {
  if (typeof module === "object" && module.exports) {
    module.exports = factory();
  } else {
    root.OLS = root.OLS || {};
    root.OLS.physics = factory();
  }
})(typeof window !== "undefined" ? window : globalThis, function () {
  "use strict";

  // ASE reference constant K_ASE (dB): -10*log10(h * nu * ref_bandwidth), evaluated at
  // 1550nm / 12.5GHz (~0.1nm) single-polarization reference. This is the standard constant
  // underlying the well-known "58 + P - L - NF - 10log10(N)" multi-amplifier OSNR formula
  // (Ramaswami & Sivarajan, "Optical Networks"). Computed here, not hardcoded, so the
  // assumptions are auditable.
  const H_PLANCK = 6.62607015e-34; // J*s
  const C_LIGHT = 299792458;       // m/s
  const REF_WAVELENGTH_M = 1550e-9;
  const REF_BANDWIDTH_HZ = 12.5e9; // ~0.1nm at 1550nm, ITU-T convention

  function computeKAseDb() {
    const nu = C_LIGHT / REF_WAVELENGTH_M;
    const noisePowerW = H_PLANCK * nu * REF_BANDWIDTH_HZ;
    const noisePowerDbm = 10 * Math.log10(noisePowerW * 1000);
    return -noisePowerDbm;
  }

  const K_ASE_DB = computeKAseDb();

  function dbToLinear(db) { return Math.pow(10, db / 10); }
  function linearToDb(x) { return 10 * Math.log10(x); }
  function dbmToMw(dbm) { return Math.pow(10, dbm / 10); }
  function mwToDbm(mw) { return 10 * Math.log10(mw); }

  function spanLossDb(distanceKm, attenuationDbPerKm) {
    return distanceKm * attenuationDbPerKm;
  }

  function effectiveLengthKm(lengthKm, attenuationDbPerKm) {
    const alphaNp = attenuationDbPerKm * Math.log(10) / 10; // dB/km -> 1/km (natural-log basis)
    return (1 - Math.exp(-alphaNp * lengthKm)) / alphaNp;
  }

  // Each real amplifier's own local OSNR, from its own local input power and own NF.
  function stageOsnrDb(inputPowerDbm, noiseFigureDb) {
    return inputPowerDbm - noiseFigureDb + K_ASE_DB;
  }

  // Once injected, a stage's noise is amplified/attenuated identically to the signal by
  // every later element, so its relative contribution to the final OSNR is fixed at the
  // moment it's injected -- hence a simple reciprocal sum, not a further cascade.
  function combineOsnrDb(dbValues) {
    if (dbValues.length === 0) return Infinity;
    const totalInverse = dbValues.reduce((sum, db) => sum + 1 / dbToLinear(db), 0);
    if (totalInverse <= 0) return Infinity;
    return linearToDb(1 / totalInverse);
  }

  // chain: array of { kind: "loss", lossDb } | { kind: "amp", gainDb, noiseFigureDb }
  function walkChainOsnr(launchPowerDbm, chain) {
    let currentPowerDbm = launchPowerDbm;
    const stageOsnrValues = [];
    const trace = [];
    for (const stage of chain) {
      const powerBeforeDbm = currentPowerDbm;
      if (stage.kind === "loss") {
        currentPowerDbm -= stage.lossDb;
        trace.push({ label: stage.label, kind: "loss", powerBeforeDbm,
          powerAfterDbm: currentPowerDbm, stageOsnrDb: null });
      } else if (stage.kind === "amp") {
        const thisStageOsnrDb = stageOsnrDb(currentPowerDbm, stage.noiseFigureDb);
        stageOsnrValues.push(thisStageOsnrDb);
        currentPowerDbm += stage.gainDb;
        trace.push({ label: stage.label, kind: "amp", powerBeforeDbm,
          powerAfterDbm: currentPowerDbm, stageOsnrDb: thisStageOsnrDb });
      } else {
        throw new Error(`walkChainOsnr: unknown stage kind "${stage.kind}"`);
      }
    }
    return {
      finalPowerDbm: currentPowerDbm,
      stageOsnrValues,
      osnrDb: combineOsnrDb(stageOsnrValues),
      trace
    };
  }

  const DEFAULT_RAMAN_K = 1.0;
  const DEFAULT_RAMAN_NF_FLOOR_DB = -1;

  // Distributed Raman modeled as its own stage spanning the segment it protects. Without
  // Raman, this stage's NF equals the segment's own passive loss (a purely lossy span
  // degrades SNR by exactly its attenuation). Raman buys back noise figure roughly in
  // proportion to its on/off gain (Islam, "Raman Amplifiers for Telecommunications"),
  // floored so it can never imply unphysical noiseless amplification. Cited simplification,
  // not a full distributed-gain simulation -- see spec §6.2.
  function ramanEffectiveNoiseFigureDb(segmentSpanLossDb, ramanOnOffGainDb, kRaman, floorDb) {
    const nf = segmentSpanLossDb - kRaman * ramanOnOffGainDb;
    return Math.max(nf, floorDb);
  }

  function buildRamanSpanStages(distanceKm, attenuationDbPerKm, passiveLossDb, ramanOnOffGainDb,
                                 kRaman, floorDb) {
    const segmentSpanLossDb = spanLossDb(distanceKm, attenuationDbPerKm) + passiveLossDb;
    const nfEffective = ramanEffectiveNoiseFigureDb(segmentSpanLossDb, ramanOnOffGainDb, kRaman, floorDb);
    return [
      { kind: "amp", gainDb: 0, noiseFigureDb: nfEffective },
      { kind: "loss", lossDb: segmentSpanLossDb - ramanOnOffGainDb }
    ];
  }

  // Nonlinear noise POWER scales as P^3 (standard GN-model result). SNR = signal/noise =
  // P / (k*P^3) = 1/(k*P^2) -- an earlier draft of this spec wrote the penalty directly as
  // dB-proportional-to-P^3, which silently breaks the launch-power-optimum behavior the
  // model exists to reproduce. Fixed by deriving SNR from noise power explicitly. See
  // spec §6.3 "Revision note".
  function nonlinearSnrDb(launchPowerDbm, kNli, effLengthKm, refLengthKm) {
    const pMw = dbmToMw(launchPowerDbm);
    const nNliMw = kNli * Math.pow(pMw, 3) * effLengthKm / refLengthKm;
    return 10 * Math.log10(pMw / nNliMw);
  }

  // Modulation penalty values are engineering-judgment estimates (dataConfidence:
  // "estimated" in the catalog), not vendor-confirmed -- see spec §4.3.
  const MODULATION_PENALTY_DB = { QPSK: 0, "8QAM": 2.2, "16QAM": 4.2 };

  // PDL (polarization-dependent loss) OSNR penalty. The worst case is a hard physical bound,
  // not an estimate: when the signal is fully aligned with the lossy axis, received signal
  // power drops by exactly the PDL ratio while the ASE noise floor is unaffected, so the
  // penalty equals the PDL value dB-for-dB (fraction = 1). Real links are rarely pinned at
  // that exact alignment, so planning uses a conservative fraction of the worst-case bound
  // by default -- an engineering judgment call (like MODULATION_PENALTY_DB above), not a
  // vendor-confirmed or literature-derived coefficient. Defaults to 0 penalty when no pdlDb
  // is supplied, so existing callers are unaffected.
  const PDL_PLANNING_FRACTION = 0.5;

  function pdlPenaltyDb(pdlDb, fraction = PDL_PLANNING_FRACTION) {
    return pdlDb * fraction;
  }

  function requiredOsnrDb({ boardOsnrRequiredDb, implPenaltyDb, modulation, pdlDb = 0 }) {
    const modPenalty = MODULATION_PENALTY_DB[modulation] ?? 0;
    return boardOsnrRequiredDb + implPenaltyDb + modPenalty + pdlPenaltyDb(pdlDb);
  }

  function verdict({ estimatedOsnrDb, requiredOsnrDb: requiredDb, designMarginDb,
                      receiverInputDbm, rxSensitivityDbm, rxOverloadDbm }) {
    const osnrMarginDb = estimatedOsnrDb - requiredDb - designMarginDb;
    const powerMarginDb = Math.min(
      receiverInputDbm - rxSensitivityDbm,
      rxOverloadDbm - receiverInputDbm
    );
    const pass = osnrMarginDb >= 0 && powerMarginDb >= 0;
    return {
      pass,
      osnrMarginDb,
      powerMarginDb,
      bindingConstraint: osnrMarginDb <= powerMarginDb ? "osnr" : "power"
    };
  }

  return {
    K_ASE_DB,
    dbToLinear,
    linearToDb,
    dbmToMw,
    mwToDbm,
    spanLossDb,
    effectiveLengthKm,
    stageOsnrDb,
    combineOsnrDb,
    walkChainOsnr,
    DEFAULT_RAMAN_K,
    DEFAULT_RAMAN_NF_FLOOR_DB,
    ramanEffectiveNoiseFigureDb,
    buildRamanSpanStages,
    nonlinearSnrDb,
    MODULATION_PENALTY_DB,
    PDL_PLANNING_FRACTION,
    pdlPenaltyDb,
    requiredOsnrDb,
    verdict
  };
});
