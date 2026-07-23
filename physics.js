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

  return {
    K_ASE_DB,
    dbToLinear,
    linearToDb,
    dbmToMw,
    mwToDbm
  };
});
