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
      ]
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
      ]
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
      ]
    }
  };

  // Architecture presets are convenience shortcuts that populate a real stage chain --
  // NOT a flat fudge score. `ramanAdjustable: false` is what structurally fixes the
  // original bug where Raman gain could be set independent of the selected architecture
  // (spec §10): the UI disables the Raman input whenever the active preset says false.
  const architecturePresets = {
    raman: { id: "raman", name: "Terminal Super Raman", preampGainDb: 20, preampNfDb: 2.1,
      defaultRamanOnOffGainDb: 16, ramanAdjustable: true, dataConfidence: "estimated" },
    hybrid: { id: "hybrid", name: "Hybrid terminal Raman", preampGainDb: 20, preampNfDb: 3.2,
      defaultRamanOnOffGainDb: 11, ramanAdjustable: true, dataConfidence: "estimated" },
    edfa: { id: "edfa", name: "Terminal EDFA", preampGainDb: 24, preampNfDb: 5.5,
      defaultRamanOnOffGainDb: 0, ramanAdjustable: false, dataConfidence: "estimated" },
    ropa: { id: "ropa", name: "Raman + ROPA", preampGainDb: 20, preampNfDb: 1.6,
      defaultRamanOnOffGainDb: 24, ramanAdjustable: true, dataConfidence: "estimated" }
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

  return { platforms, architecturePresets, fiberTypes, NLI_SCALING_FACTOR };
});
