(function (root, factory) {
  if (typeof module === "object" && module.exports) {
    module.exports = factory();
  } else {
    root.OLS = root.OLS || {};
    root.OLS.catalog = factory();
  }
})(typeof window !== "undefined" ? window : globalThis, function () {
  "use strict";

  // Sources checked 2026-07-23: Huawei OptiX OSN 9800 and Boards Datasheet (router-switch.com
  // mirror of the vendor datasheet) confirms chassis lineup and headline capacity figures.
  // General web search confirms the K36/K12 Kepler chassis family. No public source exposes
  // per-board OSNR/NF/gain/sensitivity numbers -- see the research note in the implementation
  // plan (Task 6) and spec §4.3. Every such numeric field is "estimated".

  // PDL fields (checked 2026-07-24): pdlFieldOptions are assumed *field* PDL (fiber plant +
  // connectors + WSS/ROADM passes) -- a topology property, not a board property, which is why
  // the three tiers are uniform across every board. defaultPdlTier and pdlToleranceDb (the
  // board's own rated ceiling) are the actual per-board engineering judgment calls: newer/
  // simpler-format boards default to "clean" (typically deployed on better-engineered express
  // paths), everything else defaults to "typical" so as not to assume a best-case plant with
  // no basis. pdlToleranceDb is informational only right now -- verdict() does not gate on it.
  const PDL_FIELD_OPTIONS = { clean: 0.75, typical: 2.0, degraded: 4.0 };

  // Amplifier modules (checked 2026-07-24): sourced from Huawei OSN 9800 M24 configuration
  // listings and TNG2DAP module documentation (reseller mirrors) -- see design spec
  // docs/superpowers/specs/2026-07-24-amplifier-catalog-and-signal-flow-design.md SS2-3.
  // gainRangeDb figures come from that source; nfDb is this project's own engineering
  // estimate (the source gave adjustable gain ranges only, explicitly noting NF matters but
  // not listing it) -- kept "estimated" like every other unconfirmed number in this catalog.
  // Scope: Super-C TNG2 DAP/DAPXF family only. Excluded and why: Extended-C (TNG3) and C+L
  // (WDAP/WDAPXF) baseboards (no multi-band model in this app; source marks them
  // "Conditional"/different-band); legacy C96 modules (TN52OACE1xx/TNG3OACE1xx) and
  // TN97OAU2 (source explicitly says not to auto-select these for a Super-C design); ROPA/HBA
  // (no corresponding module in this source data -- dropped rather than invented). The same
  // flat module list is used for both the booster and the preamp/line-amp position -- the
  // source shows one physical module serves either role depending on deployment position.
  const UM_AMPLIFIER_MODULES = [
    { id: "oacu14s", name: "TNG2OACU14S", gainRangeDb: [8, 14], defaultGainDb: 11, nfDb: 6.5,
      dataConfidence: "estimated", note: "Compact low-gain module; booster or intermediate use" },
    { id: "oacu21s", name: "TNG2OACU21S", gainRangeDb: [16, 21], defaultGainDb: 18, nfDb: 6.0,
      dataConfidence: "estimated", note: "Booster or moderate-span line amplifier" },
    { id: "oacu25s", name: "TNG2OACU25S", gainRangeDb: [19, 25], defaultGainDb: 22, nfDb: 5.0,
      dataConfidence: "estimated", note: "Standard OAU/line amplifier" },
    { id: "oacu32s", name: "TNG2OACU32S", gainRangeDb: [23, 32], defaultGainDb: 27, nfDb: 4.5,
      dataConfidence: "estimated", note: "High-gain OAU/preamp" },
    { id: "oacu25h", name: "TNG2OACU25H", gainRangeDb: [18, 25], defaultGainDb: 21, nfDb: 5.3,
      dataConfidence: "estimated",
      note: "Higher-output variant of OACU25S (~0.3 dB NF trade-off, estimated)" },
    { id: "oacu32h", name: "TNG2OACU32H", gainRangeDb: [23, 32], defaultGainDb: 27, nfDb: 4.8,
      dataConfidence: "estimated", note: "Higher-output variant of OACU32S (estimated)" }
  ];

  // K36/K12 Kepler amplifier board data has not been researched -- this is NOT a real Kepler
  // board catalog. It carries forward the numbers the old architecturePresets used, explicitly
  // labeled, rather than either blocking amp selection on these platforms or wrongly reusing
  // the M24-specific TNG2 module family on a different chassis line.
  const KEPLER_GENERIC_AMPLIFIER_MODULES = [
    { id: "generic-edfa", name: "Generic EDFA (placeholder)", gainRangeDb: [15, 24],
      defaultGainDb: 20, nfDb: 5.5, dataConfidence: "estimated",
      note: "Generic amplifier estimate -- Kepler-specific board data not yet researched" },
    { id: "generic-highgain", name: "Generic high-gain EDFA (placeholder)", gainRangeDb: [20, 30],
      defaultGainDb: 25, nfDb: 4.8, dataConfidence: "estimated",
      note: "Generic amplifier estimate -- Kepler-specific board data not yet researched" }
  ];

  const platforms = {
    um: {
      id: "um", name: "OSN 9800 U16/U32/U64 + M24", dataConfidence: "published",
      lines: [
        { id: "n402", name: "TNU2N402PT52", rates: [100, 200, 400], formats: ["QPSK"],
          osnrRequiredDb: { 100: 11.2, 200: 13.2, 400: 15.2 }, implPenaltyDb: 2.3,
          rxSensitivityDbm: -18, rxOverloadDbm: 2,
          pdlFieldOptions: PDL_FIELD_OPTIONS, defaultPdlTier: "typical", pdlToleranceDb: 4.5,
          note: "2x100G/200G or 1x400G programmable coherent line board",
          dataConfidence: "estimated" },
        { id: "n504", name: "TNS2N504", rates: [100, 200, 400], formats: ["QPSK", "8QAM", "16QAM"],
          osnrRequiredDb: { 100: 11, 200: 14, 400: 18.5 }, implPenaltyDb: 2.5,
          rxSensitivityDbm: -17, rxOverloadDbm: 3,
          pdlFieldOptions: PDL_FIELD_OPTIONS, defaultPdlTier: "typical", pdlToleranceDb: 3.5,
          note: "High-density programmable line board; release compatibility required",
          dataConfidence: "estimated" },
        { id: "legacy", name: "TNU1N402PT53", rates: [100, 200, 400], formats: ["16QAM"],
          osnrRequiredDb: { 100: 13, 200: 17, 400: 22 }, implPenaltyDb: 3.1,
          rxSensitivityDbm: -16, rxOverloadDbm: 3,
          pdlFieldOptions: PDL_FIELD_OPTIONS, defaultPdlTier: "typical", pdlToleranceDb: 2.5,
          note: "Higher spectral efficiency, substantially shorter reach",
          dataConfidence: "estimated" },
        { id: "n602af4", name: "TNS3N602AF4", rates: [400], formats: ["QPSK"],
          osnrRequiredDb: { 400: 15.5 }, implPenaltyDb: 2.3,
          rxSensitivityDbm: -18, rxOverloadDbm: 0,
          pdlFieldOptions: PDL_FIELD_OPTIONS, defaultPdlTier: "typical", pdlToleranceDb: 4,
          note: "2x400G SDFEC5 line board, Super C tunable, flex-grid; 2x100G capacity " +
            "included with RTU extension to full 2x400G. Planning-estimate figures only -- " +
            "not Huawei acceptance limits, carry >=3 dB OSNR margin until vendor-confirmed.",
          dataConfidence: "estimated" }
      ],
      clients: [
        { id: "t601v2", name: "TNV2T601 - 1x400GE", dataConfidence: "estimated" },
        { id: "t601v1", name: "TNV1T601 - 1x400GE", dataConfidence: "estimated" },
        { id: "t502", name: "TNV1T502 - 2x200G", dataConfidence: "estimated" },
        { id: "t404", name: "TNV8T404 - 4x100GE", dataConfidence: "estimated" }
      ],
      amplifierModules: UM_AMPLIFIER_MODULES
    },
    k36: {
      id: "k36", name: "OSN 9800 K36 Kepler", dataConfidence: "published",
      lines: [
        { id: "n602", name: "TKE1N602", rates: [400], formats: ["QPSK"],
          osnrRequiredDb: { 400: 14.5 }, implPenaltyDb: 2.1,
          rxSensitivityDbm: -19, rxOverloadDbm: 2,
          pdlFieldOptions: PDL_FIELD_OPTIONS, defaultPdlTier: "clean", pdlToleranceDb: 4.5,
          note: "2-port 400G fixed-QPSK line board", dataConfidence: "estimated" },
        { id: "n604", name: "TKE1N604", rates: [100, 200, 400], formats: ["QPSK"],
          osnrRequiredDb: { 100: 10.8, 200: 12.8, 400: 14.6 }, implPenaltyDb: 2.1,
          rxSensitivityDbm: -19, rxOverloadDbm: 2,
          pdlFieldOptions: PDL_FIELD_OPTIONS, defaultPdlTier: "clean", pdlToleranceDb: 4.5,
          note: "4-port 100G/200G/400G fixed-QPSK line board", dataConfidence: "estimated" },
        { id: "n602p", name: "TKE1N602P", rates: [200, 400, 800], formats: ["QPSK", "16QAM"],
          osnrRequiredDb: { 200: 13, 400: 18, 800: 24 }, implPenaltyDb: 2.7,
          rxSensitivityDbm: -16, rxOverloadDbm: 3,
          pdlFieldOptions: PDL_FIELD_OPTIONS, defaultPdlTier: "clean", pdlToleranceDb: 2.5,
          note: "400G/800G programmable pluggable-module line board. pdlToleranceDb reflects " +
            "the tighter 800G/16QAM case, not the more tolerant 200G/QPSK end of its range.",
          dataConfidence: "estimated" }
      ],
      clients: [
        { id: "t604", name: "TKE1T604 - 4x400GE/200GE", dataConfidence: "estimated" },
        { id: "t416", name: "TKE1T416 - 16x100GE/OTU4", dataConfidence: "estimated" },
        { id: "m608dm", name: "TKP1M608DM - 2x400G ponder", dataConfidence: "estimated" }
      ],
      amplifierModules: KEPLER_GENERIC_AMPLIFIER_MODULES
    },
    k12: {
      id: "k12", name: "OSN 9800 K12 Kepler", dataConfidence: "published",
      lines: [
        { id: "n604k12", name: "TKE1N604", rates: [100, 200, 400], formats: ["QPSK"],
          osnrRequiredDb: { 100: 10.8, 200: 12.8, 400: 14.6 }, implPenaltyDb: 2.1,
          rxSensitivityDbm: -19, rxOverloadDbm: 2,
          pdlFieldOptions: PDL_FIELD_OPTIONS, defaultPdlTier: "clean", pdlToleranceDb: 4.5,
          note: "Shares the K36 line-board portfolio in a smaller 12-slot chassis",
          dataConfidence: "estimated" }
      ],
      clients: [
        { id: "t604k12", name: "TKE1T604 - 4x400GE/200GE", dataConfidence: "estimated" }
      ],
      amplifierModules: KEPLER_GENERIC_AMPLIFIER_MODULES
    }
  };

  // Fiber physical parameters ARE genuinely published, standard ITU-T-fiber-class values
  // (independent of any Huawei-specific source).
  const fiberTypes = {
    g652: { id: "g652", name: "G.652.D", attenuationRangeDbPerKm: [0.19, 0.25],
      dispersionPsNmKm: 17, effectiveAreaUm2: 80, nonlinearCoeffPerWKm: 1.25,
      dataConfidence: "published" },
    g655: { id: "g655", name: "G.655", attenuationRangeDbPerKm: [0.19, 0.25],
      dispersionPsNmKm: 5, effectiveAreaUm2: 55, nonlinearCoeffPerWKm: 1.5,
      dataConfidence: "published" },
    ull: { id: "ull", name: "Ultra-low-loss", attenuationRangeDbPerKm: [0.15, 0.19],
      dispersionPsNmKm: 17, effectiveAreaUm2: 130, nonlinearCoeffPerWKm: 0.8,
      dataConfidence: "published" }
  };

  // Nonlinear-noise calibration constant: physics.nonlinearSnrDb() needs kNli =
  // fiberType.nonlinearCoeffPerWKm * NLI_SCALING_FACTOR. Calibrated (not first-principles --
  // the full GN-model needs symbol rate/channel spacing/count this app doesn't model, see
  // spec §6.3) against a stated reference point: 19 dBm launch, ~20.7 km effective length
  // (a single ~200 km G.652.D span, this app's own default scenario), targeting a nonlinear
  // SNR around 32 dB there -- healthy and non-dominant, consistent with real coherent systems
  // being operated below their nonlinear threshold at typical launch powers (and consistent
  // with the pre-rebuild app's own heuristic, which showed only a 0.45 dB nonlinear penalty
  // at this same launch power). An earlier value (0.0016) was never derived against a
  // reference point and made nonlinear noise exceed signal power at normal operating
  // conditions -- found and corrected during Task 8's manual verification.
  const NLI_SCALING_FACTOR = 4e-7;

  return { platforms, fiberTypes, NLI_SCALING_FACTOR };
});
