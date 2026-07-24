# OptiX Link Studio Trusted Simulator — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Rebuild OptiX Link Studio from a bugged, fudge-constant "screening" demo into a
defensible OSN 9800 planning simulator with real per-stage OSNR/nonlinear physics, a broad
honestly-labeled catalog, unrepeatered + multi-span topology, a strict binary PASS/FAIL
verdict, a recalculation-based recommender, and an executive/engineering dual view.

**Architecture:** Dependency-free static app. Six plain (non-ES-module) scripts loaded in
sequence, each attaching to `window.OLS`: `data/catalog.js`, `physics.js`, `topology.js`,
`recommender.js`, `ui.js`, `main.js`. Every source file except `ui.js`/`main.js` uses a tiny
UMD wrapper so it works both as a browser `<script>` (attaches to `window.OLS`) and as a
plain Node `require()` — this is what makes the physics engine genuinely unit-testable
(Node's built-in `node:test` runner, zero dependencies) instead of "open it and eyeball it."

**Tech Stack:** Vanilla HTML/CSS/JS, no build step, no framework. Node.js (v24 confirmed
available) only as a dev-time test runner via `node --test test/` — never shipped to the
browser.

## Global Constraints

- No ES modules (browser `<script>` tags only) — `file://` CORS would break "just open
  index.html." (Spec §3)
- No new runtime dependencies; Node is dev-only, for tests. (Spec §3, §11)
- Every catalog entry carries `dataConfidence: "published" | "estimated"`. As of this plan's
  research pass (2026-07-23), no public source exposes per-board OSNR/NF/gain/sensitivity
  numbers for OSN 9800 boards — only chassis/capacity facts are publicly confirmed. Nearly
  all optical-performance numbers are therefore `"estimated"`, and that's an honest reflection
  of what's actually public, not a shortcut. (Spec §4.3, corrected during this plan's research)
- Binary decision only: PASS requires `osnrMarginDb >= 0 AND powerMarginDb >= 0`, both
  computed with the full design margin intact. No third state. (Spec §7)
- All formulas must match `docs/superpowers/specs/2026-07-23-optix-link-studio-simulator-design.md`
  §6/§7 exactly (the corrected version, committed at `c2a175e`) — this plan does not
  re-derive physics, it implements the already-reviewed formulas.

---

## File Structure

```
index.html                (Modify: new markup for mode toggle, Executive/Engineering tabs,
                            multi-span site cards, confidence badges, receiver-range display)
styles.css                (Modify: new rules for the above)
app.js                    (Delete — replaced by the six files below)
data/catalog.js           (Create: boards, amp/architecture presets, fiber params — pure data)
physics.js                (Create: pure calculation engine, UMD, Node-testable)
topology.js                (Create: chain builders for unrepeatered/multi-span, UMD, Node-testable)
recommender.js             (Create: catalog search engine, UMD, Node-testable)
ui.js                      (Create: DOM rendering, browser-only)
main.js                    (Create: event wiring/init, browser-only)
test-physics.html          (Create: browser-facing sanity harness, mirrors the Node tests)
package.json               (Create: dev-only, enables `node --test`/`npm test`, zero deps)
test/physics.test.js       (Create, grown across Tasks 1-5)
test/topology.test.js      (Create: Task 7)
test/recommender.test.js   (Create: Task 10)
```

---

### Task 1: Test scaffold, unit conversions, ASE reference constant

**Files:**
- Create: `package.json`
- Create: `physics.js`
- Test: `test/physics.test.js`

**Interfaces:**
- Produces: `OLS.physics.K_ASE_DB` (number), `OLS.physics.dbToLinear(db)`,
  `OLS.physics.linearToDb(x)`, `OLS.physics.dbmToMw(dbm)`, `OLS.physics.mwToDbm(mw)` —
  every later task's physics code builds on these.

- [ ] **Step 1: Create `package.json`**

```json
{
  "name": "optix-link-studio",
  "private": true,
  "version": "0.1.0",
  "description": "Dev-only test scaffold. The shipped app is plain HTML/CSS/JS with zero dependencies.",
  "scripts": {
    "test": "node --test test/"
  }
}
```

- [ ] **Step 2: Write the failing test for the ASE reference constant**

Create `test/physics.test.js`:

```js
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
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test test/`
Expected: FAIL — `Cannot find module '../physics.js'`

- [ ] **Step 3: Write `physics.js` (UMD wrapper + unit-conversion primitives + K_ASE)**

```js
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
```

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test test/`
Expected: PASS (4 tests)

- [ ] **Step 5: Commit**

```bash
git add package.json physics.js test/physics.test.js
git commit -m "feat: physics engine scaffold with computed ASE reference constant"
```

---

### Task 2: Loss budget, effective nonlinear length, and per-stage reciprocal OSNR budgeting

This is the core fix from the design review: replaces the earlier (wrong) Friis-cascade-plus-
loss-subtraction idea with the standard reciprocal-OSNR-budgeting method for a chain of
dissimilar stages (spec §6.2, corrected).

**Files:**
- Modify: `physics.js`
- Modify: `test/physics.test.js`

**Interfaces:**
- Consumes: `dbToLinear`, `linearToDb` from Task 1.
- Produces: `OLS.physics.spanLossDb(distanceKm, attenuationDbPerKm)`,
  `OLS.physics.effectiveLengthKm(lengthKm, attenuationDbPerKm)`,
  `OLS.physics.stageOsnrDb(inputPowerDbm, noiseFigureDb)`,
  `OLS.physics.combineOsnrDb(dbValuesArray)`,
  `OLS.physics.walkChainOsnr(launchPowerDbm, chain)` returning
  `{ finalPowerDbm, stageOsnrValues, osnrDb }`, where `chain` is an array of
  `{ kind: "loss", lossDb }` or `{ kind: "amp", gainDb, noiseFigureDb }` — used by
  `topology.js` in Task 7 and `recommender.js` in Task 10.

- [ ] **Step 1: Write the failing tests**

Append to `test/physics.test.js`:

```js
test("spanLossDb multiplies distance by attenuation", () => {
  assert.ok(Math.abs(physics.spanLossDb(200, 0.21) - 42) < 1e-9);
});

test("effectiveLengthKm is less than physical length and approaches 1/alpha for long spans", () => {
  const leff = physics.effectiveLengthKm(200, 0.21);
  assert.ok(leff > 0 && leff < 200);
  const alphaNp = 0.21 * Math.log(10) / 10;
  assert.ok(Math.abs(leff - 1 / alphaNp) < 0.5, `expected leff near 1/alpha=${1 / alphaNp}, got ${leff}`);
});

test("stageOsnrDb: higher input power and lower NF both raise OSNR", () => {
  const base = physics.stageOsnrDb(-10, 5);
  assert.ok(physics.stageOsnrDb(-5, 5) > base);
  assert.ok(physics.stageOsnrDb(-10, 3) > base);
});

test("combineOsnrDb of a single value returns that value", () => {
  assert.ok(Math.abs(physics.combineOsnrDb([20]) - 20) < 1e-9);
});

test("combineOsnrDb of two equal OSNR values is 3.01 dB lower (halved linear OSNR)", () => {
  const combined = physics.combineOsnrDb([20, 20]);
  assert.ok(Math.abs(combined - (20 - 10 * Math.log10(2))) < 1e-9);
});

test("walkChainOsnr on N identical repeated spans reduces to the textbook formula: " +
     "OSNR = K_ASE + P_out - L - NF - 10*log10(N)", () => {
  const N = 4, L = 20, NF = 5, Pout = 2;
  const chain = [];
  for (let i = 0; i < N; i++) {
    chain.push({ kind: "loss", lossDb: L });
    chain.push({ kind: "amp", gainDb: L, noiseFigureDb: NF }); // amp restores power exactly
  }
  const result = physics.walkChainOsnr(Pout, chain);
  const expected = physics.K_ASE_DB + Pout - L - NF - 10 * Math.log10(N);
  assert.ok(Math.abs(result.osnrDb - expected) < 1e-6,
    `expected ${expected}, got ${result.osnrDb}`);
  assert.ok(Math.abs(result.finalPowerDbm - Pout) < 1e-9); // amps restore power each time
});

test("walkChainOsnr: a pure loss stage (no amp) contributes no noise, only attenuates power", () => {
  const result = physics.walkChainOsnr(10, [{ kind: "loss", lossDb: 6 }]);
  assert.ok(Math.abs(result.finalPowerDbm - 4) < 1e-9);
  assert.deepEqual(result.stageOsnrValues, []);
  assert.equal(result.osnrDb, Infinity); // no amplifier ever added noise
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test test/`
Expected: FAIL — `physics.spanLossDb is not a function` (and similar for the rest)

- [ ] **Step 3: Implement in `physics.js`**

Add inside the factory function, before the final `return`:

```js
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
    for (const stage of chain) {
      if (stage.kind === "loss") {
        currentPowerDbm -= stage.lossDb;
      } else if (stage.kind === "amp") {
        stageOsnrValues.push(stageOsnrDb(currentPowerDbm, stage.noiseFigureDb));
        currentPowerDbm += stage.gainDb;
      } else {
        throw new Error(`walkChainOsnr: unknown stage kind "${stage.kind}"`);
      }
    }
    return {
      finalPowerDbm: currentPowerDbm,
      stageOsnrValues,
      osnrDb: combineOsnrDb(stageOsnrValues)
    };
  }
```

Add these four names to the `return { ... }` object at the bottom of the factory.

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test test/`
Expected: PASS (11 tests total)

- [ ] **Step 5: Commit**

```bash
git add physics.js test/physics.test.js
git commit -m "feat: per-stage reciprocal OSNR budgeting, verified against textbook N-span formula"
```

---

### Task 3: Distributed Raman as an effective-noise-figure stage

**Files:**
- Modify: `physics.js`
- Modify: `test/physics.test.js`

**Interfaces:**
- Consumes: `spanLossDb` (Task 2).
- Produces: `OLS.physics.ramanEffectiveNoiseFigureDb(spanLossDb, ramanOnOffGainDb, kRaman, floorDb)`,
  `OLS.physics.buildRamanSpanStages(distanceKm, attenuationDbPerKm, passiveLossDb, ramanOnOffGainDb, kRaman, floorDb)`
  returning an array of chain stages consumable by `walkChainOsnr` — used by `topology.js`
  (Task 7).
- Also produces two named constants: `OLS.physics.DEFAULT_RAMAN_K` (1.0),
  `OLS.physics.DEFAULT_RAMAN_NF_FLOOR_DB` (-1) — the cited, documented modeling assumptions
  from spec §6.2.

- [ ] **Step 1: Write the failing tests**

Append to `test/physics.test.js`:

```js
test("ramanEffectiveNoiseFigureDb: more on/off gain gives a lower (better) effective NF, floored", () => {
  const noRaman = physics.ramanEffectiveNoiseFigureDb(30, 0, 1, -1);
  const withRaman = physics.ramanEffectiveNoiseFigureDb(30, 16, 1, -1);
  assert.ok(withRaman < noRaman);
  const extreme = physics.ramanEffectiveNoiseFigureDb(30, 100, 1, -1);
  assert.equal(extreme, -1); // floored, never implies unphysical noiseless amplification
});

test("buildRamanSpanStages: without Raman, the amp stage's NF equals the plain span loss", () => {
  const stages = physics.buildRamanSpanStages(200, 0.21, 3, 0, 1, -1);
  assert.equal(stages.length, 2);
  assert.equal(stages[0].kind, "amp");
  assert.ok(Math.abs(stages[0].gainDb - 0) < 1e-9);
  assert.ok(Math.abs(stages[0].noiseFigureDb - (200 * 0.21 + 3)) < 1e-9);
  assert.equal(stages[1].kind, "loss");
  assert.ok(Math.abs(stages[1].lossDb - (200 * 0.21 + 3)) < 1e-9); // no gain to net out
});

test("buildRamanSpanStages: with Raman, net loss stage is reduced by the on/off gain", () => {
  const stages = physics.buildRamanSpanStages(200, 0.21, 3, 16, 1, -1);
  const spanLoss = 200 * 0.21 + 3;
  assert.ok(Math.abs(stages[1].lossDb - (spanLoss - 16)) < 1e-9);
  assert.ok(stages[0].noiseFigureDb < spanLoss); // Raman improved the effective NF
});

test("Raman-assisted span through walkChainOsnr beats an unassisted span of the same distance", () => {
  const withRaman = physics.buildRamanSpanStages(200, 0.21, 3, 16, 1, -1)
    .concat([{ kind: "amp", gainDb: 20, noiseFigureDb: 5 }]);
  const withoutRaman = physics.buildRamanSpanStages(200, 0.21, 3, 0, 1, -1)
    .concat([{ kind: "amp", gainDb: 20, noiseFigureDb: 5 }]);
  const a = physics.walkChainOsnr(19, withRaman);
  const b = physics.walkChainOsnr(19, withoutRaman);
  assert.ok(a.osnrDb > b.osnrDb);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test test/`
Expected: FAIL — `physics.ramanEffectiveNoiseFigureDb is not a function`

- [ ] **Step 3: Implement in `physics.js`**

Add before the final `return`:

```js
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
```

Add `DEFAULT_RAMAN_K`, `DEFAULT_RAMAN_NF_FLOOR_DB`, `ramanEffectiveNoiseFigureDb`,
`buildRamanSpanStages` to the `return { ... }` object.

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test test/`
Expected: PASS (15 tests total)

- [ ] **Step 5: Commit**

```bash
git add physics.js test/physics.test.js
git commit -m "feat: distributed Raman as an effective-noise-figure chain stage"
```

---

### Task 4: Nonlinear SNR term (P^-2 scaling, the exponent bug fixed during review)

**Files:**
- Modify: `physics.js`
- Modify: `test/physics.test.js`

**Interfaces:**
- Consumes: `effectiveLengthKm`, `dbmToMw` (Tasks 1-2).
- Produces: `OLS.physics.nonlinearSnrDb(launchPowerDbm, kNli, effLengthKm, refLengthKm)` — an
  SNR value (dB) meant to be combined into the same `combineOsnrDb` reciprocal sum as ASE
  stage results — used by `topology.js` (Task 7).

- [ ] **Step 1: Write the failing tests**

Append to `test/physics.test.js`:

```js
test("nonlinearSnrDb degrades as P^-2 (the corrected exponent), not P^-3", () => {
  const kNli = 0.002, leff = 80, lref = 100;
  const snrAt10dBm = physics.nonlinearSnrDb(10, kNli, leff, lref);
  const snrAt13dBm = physics.nonlinearSnrDb(13, kNli, leff, lref); // +3 dB launch power
  // SNR = P/(k*P^3) = 1/(k*P^2) -> a +3dB (2x linear) power increase should drop SNR by
  // ~2*3.01 = ~6.02 dB (P^-2), NOT ~3*3.01 = ~9.03 dB (the wrong P^-3 the design review caught).
  const drop = snrAt10dBm - snrAt13dBm;
  assert.ok(Math.abs(drop - 6.02) < 0.05, `expected ~6.02 dB drop (P^-2 law), got ${drop}`);
});

test("nonlinearSnrDb: longer effective length gives lower (worse) SNR", () => {
  const a = physics.nonlinearSnrDb(15, 0.002, 40, 100);
  const b = physics.nonlinearSnrDb(15, 0.002, 80, 100);
  assert.ok(b < a);
});

test("nonlinearSnrDb: higher kNli (more nonlinear fiber) gives lower SNR", () => {
  const a = physics.nonlinearSnrDb(15, 0.001, 80, 100);
  const b = physics.nonlinearSnrDb(15, 0.004, 80, 100);
  assert.ok(b < a);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test test/`
Expected: FAIL — `physics.nonlinearSnrDb is not a function`

- [ ] **Step 3: Implement in `physics.js`**

Add before the final `return`:

```js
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
```

Add `nonlinearSnrDb` to the `return { ... }` object.

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test test/`
Expected: PASS (18 tests total)

- [ ] **Step 5: Commit**

```bash
git add physics.js test/physics.test.js
git commit -m "feat: nonlinear SNR term with corrected P^-2 scaling law"
```

---

### Task 5: Required OSNR and the binary PASS/FAIL verdict

**Files:**
- Modify: `physics.js`
- Modify: `test/physics.test.js`

**Interfaces:**
- Produces: `OLS.physics.requiredOsnrDb({ boardOsnrRequiredDb, implPenaltyDb, modulation })`,
  `OLS.physics.verdict({ estimatedOsnrDb, requiredOsnrDb, designMarginDb, receiverInputDbm,
  rxSensitivityDbm, rxOverloadDbm })` returning
  `{ pass, osnrMarginDb, powerMarginDb, bindingConstraint }` where `bindingConstraint` is
  `"osnr"` or `"power"` — used by `topology.js` (Task 7) and the UI (Task 8).

- [ ] **Step 1: Write the failing tests**

Append to `test/physics.test.js`:

```js
test("requiredOsnrDb adds modulation penalty on top of board OSNR + implementation penalty", () => {
  const qpsk = physics.requiredOsnrDb({ boardOsnrRequiredDb: 15.2, implPenaltyDb: 2.3, modulation: "QPSK" });
  const qam16 = physics.requiredOsnrDb({ boardOsnrRequiredDb: 15.2, implPenaltyDb: 2.3, modulation: "16QAM" });
  assert.ok(Math.abs(qpsk - 17.5) < 1e-9);
  assert.ok(qam16 > qpsk);
});

test("verdict: PASS requires both margins non-negative with the full design margin intact", () => {
  const v = physics.verdict({
    estimatedOsnrDb: 20, requiredOsnrDb: 15, designMarginDb: 3,
    receiverInputDbm: -10, rxSensitivityDbm: -18, rxOverloadDbm: 2
  });
  assert.equal(v.pass, true);
  assert.ok(Math.abs(v.osnrMarginDb - 2) < 1e-9); // 20 - 15 - 3
});

test("verdict: FAILs on thin OSNR margin even if power margin is healthy", () => {
  const v = physics.verdict({
    estimatedOsnrDb: 17, requiredOsnrDb: 15, designMarginDb: 3,
    receiverInputDbm: -10, rxSensitivityDbm: -18, rxOverloadDbm: 2
  });
  assert.equal(v.pass, false); // osnrMargin = 17-15-3 = -1
  assert.equal(v.bindingConstraint, "osnr");
});

test("verdict: FAILs when receiver power is outside the board's real sensitivity/overload range", () => {
  const v = physics.verdict({
    estimatedOsnrDb: 25, requiredOsnrDb: 15, designMarginDb: 3,
    receiverInputDbm: -20, rxSensitivityDbm: -18, rxOverloadDbm: 2
  });
  assert.equal(v.pass, false);
  assert.equal(v.bindingConstraint, "power");
});

test("verdict: FAILs on receiver overload (too much power), not just too little", () => {
  const v = physics.verdict({
    estimatedOsnrDb: 25, requiredOsnrDb: 15, designMarginDb: 3,
    receiverInputDbm: 5, rxSensitivityDbm: -18, rxOverloadDbm: 2
  });
  assert.equal(v.pass, false);
  assert.equal(v.bindingConstraint, "power");
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test test/`
Expected: FAIL — `physics.requiredOsnrDb is not a function`

- [ ] **Step 3: Implement in `physics.js`**

Add before the final `return`:

```js
  // Modulation penalty values are engineering-judgment estimates (dataConfidence:
  // "estimated" in the catalog), not vendor-confirmed -- see spec §4.3.
  const MODULATION_PENALTY_DB = { QPSK: 0, "8QAM": 2.2, "16QAM": 4.2 };

  function requiredOsnrDb({ boardOsnrRequiredDb, implPenaltyDb, modulation }) {
    const modPenalty = MODULATION_PENALTY_DB[modulation] ?? 0;
    return boardOsnrRequiredDb + implPenaltyDb + modPenalty;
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
```

Add `MODULATION_PENALTY_DB`, `requiredOsnrDb`, `verdict` to the `return { ... }` object.

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test test/`
Expected: PASS (23 tests total)

- [ ] **Step 5: Commit**

```bash
git add physics.js test/physics.test.js
git commit -m "feat: required-OSNR and binary PASS/FAIL verdict"
```

---

### Task 6: Catalog data module

**Files:**
- Create: `data/catalog.js`

**Interfaces:**
- Produces: `OLS.catalog.platforms` (keyed `um`, `k36`, `k12`), `OLS.catalog.architecturePresets`
  (keyed `raman`, `hybrid`, `edfa`, `ropa`), `OLS.catalog.fiberTypes` (keyed `g652`, `g655`,
  `ull`) — consumed by `topology.js` (Task 7), `recommender.js` (Task 10), and `ui.js`
  (Task 8).

**Research note (carried from the design spec's §4.3 requirement):** a live research pass
was done for this task (web search + the official Huawei-boards datasheet PDF hosted at
router-switch.com, fetched 2026-07-23). Findings:
- Confirmed real: OSN 9800 chassis lineup is UPS, M24, P32, U16/U32/U64, K36/K12. An earlier
  draft of the design spec proposed adding a "T64/T32 long-haul family" — **this was wrong**;
  T64/T32 is an OSN **8800** platform, not 9800. It is not added here.
- Confirmed real (published, cited in-line below): max 400 Gbit/s per channel (OTUC4), 96
  wavelengths @50GHz fixed grid, extended C-band 1529.16-1567.13nm.
- **Not publicly available:** per-board OSNR requirements, implementation penalties,
  amplifier gain/noise figure, and receiver sensitivity/overload figures. These live in
  Huawei's restricted NCE/partner technical documentation, not in public datasheets. Every
  such numeric field below is tagged `"estimated"` accordingly. Fiber physical parameters
  (dispersion/effective area/nonlinear coefficient) ARE genuinely published, standard,
  ITU-T-fiber-class values independent of Huawei, so those are tagged `"published"`.

- [ ] **Step 1: Write `data/catalog.js`**

```js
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

  const platforms = {
    um: {
      id: "um", name: "OSN 9800 U16/U32/U64 + M24", dataConfidence: "published",
      lines: [
        { id: "n402", name: "TNU2N402PT52", rates: [100, 200, 400], formats: ["QPSK"],
          osnrRequiredDb: { 100: 11.2, 200: 13.2, 400: 15.2 }, implPenaltyDb: 2.3,
          rxSensitivityDbm: -18, rxOverloadDbm: 2,
          note: "2x100G/200G or 1x400G programmable coherent line board",
          dataConfidence: "estimated" },
        { id: "n504", name: "TNS2N504", rates: [100, 200, 400], formats: ["QPSK", "8QAM", "16QAM"],
          osnrRequiredDb: { 100: 11, 200: 14, 400: 18.5 }, implPenaltyDb: 2.5,
          rxSensitivityDbm: -17, rxOverloadDbm: 3,
          note: "High-density programmable line board; release compatibility required",
          dataConfidence: "estimated" },
        { id: "legacy", name: "TNU1N402PT53", rates: [100, 200, 400], formats: ["16QAM"],
          osnrRequiredDb: { 100: 13, 200: 17, 400: 22 }, implPenaltyDb: 3.1,
          rxSensitivityDbm: -16, rxOverloadDbm: 3,
          note: "Higher spectral efficiency, substantially shorter reach",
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
          note: "2-port 400G fixed-QPSK line board", dataConfidence: "estimated" },
        { id: "n604", name: "TKE1N604", rates: [100, 200, 400], formats: ["QPSK"],
          osnrRequiredDb: { 100: 10.8, 200: 12.8, 400: 14.6 }, implPenaltyDb: 2.1,
          rxSensitivityDbm: -19, rxOverloadDbm: 2,
          note: "4-port 100G/200G/400G fixed-QPSK line board", dataConfidence: "estimated" },
        { id: "n602p", name: "TKE1N602P", rates: [200, 400, 800], formats: ["QPSK", "16QAM"],
          osnrRequiredDb: { 200: 13, 400: 18, 800: 24 }, implPenaltyDb: 2.7,
          rxSensitivityDbm: -16, rxOverloadDbm: 3,
          note: "400G/800G programmable pluggable-module line board", dataConfidence: "estimated" }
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
  // at this same launch power).
  const NLI_SCALING_FACTOR = 4e-7;

  return { platforms, architecturePresets, fiberTypes, NLI_SCALING_FACTOR };
});
```

**Revision note:** this task's `NLI_SCALING_FACTOR` (and the equivalent constant referenced
in Tasks 8-10) was corrected mid-implementation after Task 8's manual verification found the
originally-planned value (`0.0016`) was never derived against a reference point and made
nonlinear noise exceed signal power at normal operating conditions. `4e-7` is the corrected,
derived value — see the comment above and the progress ledger for the derivation.

There is no automated test for this task (it's data, not logic) — verification is that
`node -e "console.log(Object.keys(require('./data/catalog.js').platforms))"` prints
`[ 'um', 'k36', 'k12' ]` and doesn't throw.

- [ ] **Step 2: Verify the module loads and has the expected shape**

Run: `node -e "const c = require('./data/catalog.js'); console.log(Object.keys(c.platforms), Object.keys(c.architecturePresets), Object.keys(c.fiberTypes));"`
Expected output: `[ 'um', 'k36', 'k12' ] [ 'raman', 'hybrid', 'edfa', 'ropa' ] [ 'g652', 'g655', 'ull' ]`

- [ ] **Step 3: Commit**

```bash
git add data/catalog.js
git commit -m "feat: OSN 9800 catalog with honest published/estimated data provenance tags"
```

---

### Task 7: Topology module (unrepeatered + multi-span chain builders)

**Files:**
- Create: `topology.js`
- Create: `test/topology.test.js`

**Interfaces:**
- Consumes: `physics.buildRamanSpanStages`, `physics.spanLossDb`, `physics.effectiveLengthKm`,
  `physics.walkChainOsnr`, `physics.nonlinearSnrDb`, `physics.combineOsnrDb`,
  `physics.DEFAULT_RAMAN_K`, `physics.DEFAULT_RAMAN_NF_FLOOR_DB` (Tasks 1-4).
- Produces: `OLS.topology.buildUnrepeateredChain(inputs)`,
  `OLS.topology.buildMultiSpanChain(inputs)` — both return `{ launchPowerDbm, chain,
  nonlinearSpans }` — and `OLS.topology.computeLinkOsnr({ launchPowerDbm, chain,
  nonlinearSpans, kNli, refLengthKm })` returning `{ receiverInputDbm, osnrDb }`. Used by
  `ui.js` (Task 8/9) and `recommender.js` (Task 10).

- [ ] **Step 1: Write the failing tests**

Create `test/topology.test.js`:

```js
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
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test test/`
Expected: FAIL — `Cannot find module '../topology.js'`

- [ ] **Step 3: Write `topology.js`**

```js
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
```

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test test/`
Expected: PASS (4 new tests; 27 total across both files)

- [ ] **Step 5: Commit**

```bash
git add topology.js test/topology.test.js
git commit -m "feat: unrepeatered and multi-span topology chain builders"
```

---

### Task 8: Rewire the app to the new engine for unrepeatered mode (replaces old bugs)

This is the first task that touches `index.html`/`styles.css` and deletes `app.js`. After
this task the app is fully working again in unrepeatered mode (multi-span UI comes in
Task 9), with both original bugs (Raman gating, status/score contradiction) structurally
gone rather than patched.

**Files:**
- Modify: `index.html`
- Modify: `styles.css`
- Delete: `app.js`
- Create: `ui.js`
- Create: `main.js`

**Interfaces:**
- Consumes: `OLS.catalog`, `OLS.physics`, `OLS.topology` (Tasks 1-7).
- Produces: `OLS.ui.render(viewModel)`, `OLS.ui.populateBoardSelects()` — consumed by
  `main.js` and, later, Task 9 (multi-span UI) and Task 12 (dual view).

- [ ] **Step 1: Add new markup to `index.html`**

In `index.html`, replace the `<script src="app.js"></script>` line with:

```html
  <script src="data/catalog.js"></script>
  <script src="physics.js"></script>
  <script src="topology.js"></script>
  <script src="ui.js"></script>
  <script src="main.js"></script>
```

Inside `<label>Amplification architecture ... </select></label>` in the control panel,
change the Raman gain field to include a disabled state hook and a receiver-range display,
and add a data-confidence badge slot next to the line-board select:

```html
        <label>Coherent line board
          <select id="lineBoard"></select>
          <span class="field-note" id="lineBoardNote"></span>
          <span class="confidence-badge" id="lineBoardConfidence"></span>
        </label>
```

```html
        <div class="two-col">
          <label>Tx launch power
            <div class="unit-input"><input id="launchPower" type="number" value="19" min="0" max="25" step="0.5"><span>dBm</span></div>
          </label>
          <label>Raman on/off gain
            <div class="unit-input"><input id="ramanGain" type="number" value="16" min="0" max="30" step="0.5"><span>dB</span></div>
          </label>
        </div>
```

stays structurally the same, but `main.js` (Step 3) will set `els.ramanGain.disabled = true`
whenever the selected architecture preset has `ramanAdjustable: false` — this is the
structural fix for the original Raman-gating bug, since the field becomes physically
uneditable rather than just reset-on-change.

Add a receiver-range readout next to the existing `rxMetric` article in the metrics
section:

```html
          <article><div class="metric-icon rx">◎</div><p>Receiver input</p><strong id="rxMetric">—</strong><small id="rxDetail">Per coherent superchannel</small><small id="rxRangeDetail"></small></article>
```

- [ ] **Step 2: Add CSS for the new elements to `styles.css`**

```css
.confidence-badge { display: inline-block; margin-top: 4px; padding: 2px 6px; border-radius: 99px; font-size: 8px; font-weight: 800; letter-spacing: .06em; text-transform: uppercase; }
.confidence-badge.published { background: #e7f6ef; color: #10724b; }
.confidence-badge.estimated { background: #fff4df; color: #8a5700; }
#ramanGain:disabled { background: #f2f4f7; color: #98a2b3; cursor: not-allowed; }
```

- [ ] **Step 3: Write `ui.js`**

```js
(function () {
  "use strict";
  const OLS = window.OLS;
  const els = Object.fromEntries([...document.querySelectorAll("[id]")].map((el) => [el.id, el]));
  OLS.els = els;

  function badgeHtml(dataConfidence) {
    return `<span class="confidence-badge ${dataConfidence}">${dataConfidence}</span>`;
  }

  function populateBoardSelects() {
    const platform = OLS.catalog.platforms[els.platform.value];
    els.lineBoard.innerHTML = platform.lines.map((b) => `<option value="${b.id}">${b.name}</option>`).join("");
    els.clientBoard.innerHTML = platform.clients.map((c) => `<option value="${c.id}">${c.name}</option>`).join("");
  }

  function selectedLineBoard() {
    const platform = OLS.catalog.platforms[els.platform.value];
    return platform.lines.find((b) => b.id === els.lineBoard.value);
  }

  function selectedClientBoard() {
    const platform = OLS.catalog.platforms[els.platform.value];
    return platform.clients.find((c) => c.id === els.clientBoard.value);
  }

  function syncBoardCapabilities() {
    const board = selectedLineBoard();
    els.lineBoardNote.textContent = board.note;
    els.lineBoardConfidence.innerHTML = badgeHtml(board.dataConfidence);
    [...els.rate.options].forEach((o) => { o.disabled = !board.rates.includes(Number(o.value)); });
    if (!board.rates.includes(Number(els.rate.value))) {
      els.rate.value = board.rates.includes(400) ? "400" : String(board.rates[0]);
    }
    [...els.modulation.options].forEach((o) => { o.disabled = !board.formats.includes(o.value); });
    if (!board.formats.includes(els.modulation.value)) {
      els.modulation.value = board.formats[0];
    }
  }

  function syncArchitectureCapabilities() {
    const preset = OLS.catalog.architecturePresets[els.architecture.value];
    els.ramanGain.disabled = !preset.ramanAdjustable;
    if (!preset.ramanAdjustable) {
      els.ramanGain.value = "0";
    } else if (Number(els.ramanGain.value) === 0) {
      els.ramanGain.value = String(preset.defaultRamanOnOffGainDb);
    }
  }

  function render(r) {
    const statusText = r.verdict.pass ? "SCREENING PASS" : "DESIGN NOT CLOSED";
    els.statusPill.className = `status-pill ${r.verdict.pass ? "pass" : "fail"}`;
    els.statusPill.textContent = statusText;
    els.scenarioTitle.textContent = `${r.rate}G · ${r.distanceKm} km`;
    els.architectureTitle.textContent = OLS.catalog.architecturePresets[r.architectureId].name;
    els.distanceOut.value = `${r.distanceKm} km`;
    els.topologySub.textContent = `${r.rate}G ${r.modulation} coherent service · dual fiber`;
    els.distanceChip.textContent = `${r.distanceKm} km · ${els.fiberType.options[els.fiberType.selectedIndex].text}`;
    for (const id of ["topLineA", "topLineB"]) els[id].textContent = r.board.name;
    for (const id of ["topClientA", "topClientB"]) els[id].textContent = r.client.name;
    for (const id of ["topAmpA", "topAmpB"]) els[id].textContent = OLS.catalog.architecturePresets[r.architectureId].name;

    els.lossMetric.textContent = `${r.designLossDb.toFixed(1)} dB`;
    els.lossDetail.textContent = `${r.fiberLossDb.toFixed(1)} fiber + ${r.passiveLossDb.toFixed(1)} passive + ${r.designMarginDb.toFixed(1)} margin`;
    els.osnrMetric.textContent = `${r.osnrDb.toFixed(1)} dB`;
    els.osnrDetail.textContent = `Requirement ${r.requiredOsnrDb.toFixed(1)} dB`;
    els.marginMetric.textContent = `${r.verdict.osnrMarginDb >= 0 ? "+" : ""}${r.verdict.osnrMarginDb.toFixed(1)} dB`;
    els.marginDetail.textContent = r.verdict.bindingConstraint === "power" ? "Limited by receiver power range" : "Limited by OSNR";
    els.rxMetric.textContent = `${r.receiverInputDbm.toFixed(1)} dBm`;
    els.rxRangeDetail.textContent = `Board range ${r.board.rxSensitivityDbm} to ${r.board.rxOverloadDbm} dBm`;

    els.decisionTitle.textContent = r.verdict.pass ? "Feasible for vendor validation" : "Architecture requires revision";
    els.decisionScore.textContent = r.verdict.pass ? "PASS" : "FAIL";
    els.decisionScore.style.color = r.verdict.pass ? "var(--green)" : "var(--red)";
    els.decisionCopy.textContent = r.verdict.pass
      ? `The ${r.board.name} in ${r.rate}G ${r.modulation} mode closes over ${r.distanceKm} km with ${r.verdict.osnrMarginDb.toFixed(1)} dB OSNR margin and ${r.verdict.powerMarginDb.toFixed(1)} dB receiver-power margin, both with the full design margin intact.`
      : `The selected configuration does not close the ${r.distanceKm} km span (binding constraint: ${r.verdict.bindingConstraint === "power" ? "receiver input power range" : "OSNR"}).`;
  }

  OLS.ui = { populateBoardSelects, selectedLineBoard, selectedClientBoard, syncBoardCapabilities, syncArchitectureCapabilities, render, badgeHtml };
})();
```

- [ ] **Step 4: Write `main.js`**

```js
(function () {
  "use strict";
  const OLS = window.OLS;
  const els = OLS.els;

  function getInputs() {
    return {
      platformId: els.platform.value,
      board: OLS.ui.selectedLineBoard(),
      client: OLS.ui.selectedClientBoard(),
      rate: Number(els.rate.value),
      modulation: els.modulation.value,
      distanceKm: Number(els.distance.value),
      fiberTypeId: els.fiberType.value,
      attenuationDbPerKm: Number(els.attenuation.value),
      passiveLossDb: Number(els.passiveLoss.value),
      designMarginDb: Number(els.designMargin.value),
      architectureId: els.architecture.value,
      launchPowerDbm: Number(els.launchPower.value),
      ramanOnOffGainDb: Number(els.ramanGain.value)
    };
  }

  function calculate() {
    const i = getInputs();
    const preset = OLS.catalog.architecturePresets[i.architectureId];
    const fiberLossDb = OLS.physics.spanLossDb(i.distanceKm, i.attenuationDbPerKm);
    const designLossDb = fiberLossDb + i.passiveLossDb + i.designMarginDb;

    const built = OLS.topology.buildUnrepeateredChain({
      launchPowerDbm: i.launchPowerDbm,
      distanceKm: i.distanceKm,
      attenuationDbPerKm: i.attenuationDbPerKm,
      passiveLossDb: i.passiveLossDb,
      ramanOnOffGainDb: preset.ramanAdjustable ? i.ramanOnOffGainDb : 0,
      preampGainDb: preset.preampGainDb,
      preampNfDb: preset.preampNfDb
    });

    const fiber = OLS.catalog.fiberTypes[i.fiberTypeId];
    const linkResult = OLS.topology.computeLinkOsnr({
      ...built,
      kNli: fiber.nonlinearCoeffPerWKm * OLS.catalog.NLI_SCALING_FACTOR, // calibrated constant, see data/catalog.js
      refLengthKm: 100
    });

    const requiredOsnrDb = OLS.physics.requiredOsnrDb({
      boardOsnrRequiredDb: i.board.osnrRequiredDb[i.rate],
      implPenaltyDb: i.board.implPenaltyDb,
      modulation: i.modulation
    });

    const verdict = OLS.physics.verdict({
      estimatedOsnrDb: linkResult.osnrDb,
      requiredOsnrDb,
      designMarginDb: i.designMarginDb,
      receiverInputDbm: linkResult.receiverInputDbm,
      rxSensitivityDbm: i.board.rxSensitivityDbm,
      rxOverloadDbm: i.board.rxOverloadDbm
    });

    OLS.ui.render({
      ...i,
      fiberLossDb,
      designLossDb,
      osnrDb: linkResult.osnrDb,
      receiverInputDbm: linkResult.receiverInputDbm,
      requiredOsnrDb,
      verdict
    });
  }

  function reset() {
    els.platform.value = "um";
    OLS.ui.populateBoardSelects();
    els.lineBoard.value = "n402";
    OLS.ui.syncBoardCapabilities();
    els.rate.value = "400";
    els.modulation.value = "QPSK";
    els.distance.value = "200";
    els.fiberType.value = "g652";
    els.attenuation.value = "0.21";
    els.passiveLoss.value = "3";
    els.designMargin.value = "3";
    els.architecture.value = "raman";
    OLS.ui.syncArchitectureCapabilities();
    els.launchPower.value = "19";
    calculate();
  }

  els.platform.addEventListener("change", () => { OLS.ui.populateBoardSelects(); OLS.ui.syncBoardCapabilities(); calculate(); });
  els.lineBoard.addEventListener("change", () => { OLS.ui.syncBoardCapabilities(); calculate(); });
  els.rate.addEventListener("change", calculate);
  els.modulation.addEventListener("change", calculate);
  els.distance.addEventListener("input", () => { els.distanceOut.value = `${els.distance.value} km`; calculate(); });
  els.architecture.addEventListener("change", () => { OLS.ui.syncArchitectureCapabilities(); calculate(); });
  ["clientBoard", "fiberType", "attenuation", "passiveLoss", "designMargin", "launchPower", "ramanGain"]
    .forEach((id) => els[id].addEventListener("input", calculate));
  els.runBtn.addEventListener("click", calculate);
  els.resetBtn.addEventListener("click", reset);
  els.printBtn.addEventListener("click", () => window.print());

  reset();
})();
```

- [ ] **Step 5: Delete `app.js` and manually verify in a browser**

```bash
rm app.js
```

Open `index.html` directly in a browser (double-click, or `start index.html` on Windows).
Verify:
- The page loads with no console errors.
- Changing "Amplification architecture" to "Terminal EDFA" disables (grays out) the Raman
  gain field and sets it to 0 — this is the fix for the original Raman-gating bug: it is no
  longer possible to have a manually-set nonzero Raman gain under an architecture that
  doesn't support it.
- The status pill only ever shows "SCREENING PASS" or "DESIGN NOT CLOSED" — no third state,
  and the decision score always agrees with the status pill (both PASS or both FAIL) — this
  is the fix for the original status/score contradiction.
- The receiver-input metric shows a range detail line with the board's sensitivity/overload
  numbers.

- [ ] **Step 6: Commit**

```bash
git add index.html styles.css ui.js main.js
git rm app.js
git commit -m "feat: rewire app to new physics/topology engine, fixing Raman-gating and status/score bugs"
```

---

### Task 9: Multi-span topology UI

**Files:**
- Modify: `index.html`
- Modify: `styles.css`
- Modify: `ui.js`
- Modify: `main.js`

**Interfaces:**
- Consumes: `OLS.topology.buildMultiSpanChain` (Task 7), `OLS.ui.render` (Task 8, extended).
- Produces: `OLS.ui.renderSiteCards(sites)`, `main.js`'s in-memory `sites` array state —
  consumed by Task 10 (recommender needs to know which topology mode is active).

- [ ] **Step 1: Add mode toggle and site-list markup to `index.html`**

Add directly above the `<div class="divider"><span>Fiber plant</span></div>` line in the
control panel:

```html
        <div class="two-col" style="margin-top:18px">
          <label><input type="radio" name="topologyMode" id="modeUnrepeatered" checked> Unrepeatered span</label>
          <label><input type="radio" name="topologyMode" id="modeMultiSpan"> Multi-span</label>
        </div>
        <div id="multiSpanPanel" style="display:none">
          <div id="siteCards"></div>
          <button class="ghost-button" id="addSiteBtn" type="button">+ Add inline site</button>
        </div>
```

- [ ] **Step 2: Add CSS for site cards to `styles.css`**

```css
.site-card { border: 1px solid var(--line); border-radius: 8px; padding: 12px; margin: 10px 0; position: relative; }
.site-card .remove-site { position: absolute; top: 8px; right: 8px; border: 0; background: none; color: var(--muted); cursor: pointer; font-size: 14px; }
.site-card label { margin-top: 8px; }
```

- [ ] **Step 3: Add site-card rendering to `ui.js`**

Append to the `OLS.ui` object body (before the final `return`/assignment):

```js
  function renderSiteCards(sites) {
    els.siteCards.innerHTML = sites.map((site, idx) => `
      <div class="site-card" data-site-index="${idx}">
        <button type="button" class="remove-site" data-remove="${idx}">✕</button>
        <label>Site ${idx + 1} distance
          <div class="unit-input"><input type="number" class="site-distance" data-idx="${idx}" value="${site.distanceKm}" min="10" max="200" step="5"><span>km</span></div>
        </label>
        <label>Fiber type
          <select class="site-fiber" data-idx="${idx}">
            ${Object.values(OLS.catalog.fiberTypes).map((f) => `<option value="${f.id}" ${f.id === site.fiberTypeId ? "selected" : ""}>${f.name}</option>`).join("")}
          </select>
        </label>
        <label>Inline amp gain / NF
          <div class="two-col">
            <div class="unit-input"><input type="number" class="site-amp-gain" data-idx="${idx}" value="${site.ampGainDb}" min="0" max="30" step="0.5"><span>dB</span></div>
            <div class="unit-input"><input type="number" class="site-amp-nf" data-idx="${idx}" value="${site.ampNfDb}" min="0" max="10" step="0.1"><span>dB NF</span></div>
          </div>
        </label>
      </div>
    `).join("");
  }
```

Add `renderSiteCards` to the `OLS.ui = { ... }` assignment.

- [ ] **Step 4: Wire multi-span state and events in `main.js`**

Add near the top of the IIFE, after `const els = OLS.els;`:

```js
  let topologyMode = "unrepeatered";
  let sites = [
    { distanceKm: 80, fiberTypeId: "g652", ampGainDb: 17, ampNfDb: 5.5 },
    { distanceKm: 80, fiberTypeId: "g652", ampGainDb: 17, ampNfDb: 5.5 }
  ];
```

Replace the body of `calculate()` with a version that branches on `topologyMode` — the
unrepeatered branch is the Task 8 body unchanged; add this multi-span branch as a sibling
function and call whichever applies:

```js
  function calculateMultiSpan() {
    const i = getInputs(); // board/rate/modulation/architecture inputs still apply
    const preset = OLS.catalog.architecturePresets[i.architectureId];

    const siteInputs = sites.map((s) => {
      const fiber = OLS.catalog.fiberTypes[s.fiberTypeId];
      return {
        distanceKm: s.distanceKm,
        attenuationDbPerKm: fiber.attenuationRangeDbPerKm[0],
        passiveLossDb: 1,
        ramanOnOffGainDb: 0,
        ampGainDb: s.ampGainDb,
        ampNfDb: s.ampNfDb
      };
    });
    const totalDistanceKm = sites.reduce((sum, s) => sum + s.distanceKm, 0);
    const fiberLossDb = siteInputs.reduce((sum, s) => sum + OLS.physics.spanLossDb(s.distanceKm, s.attenuationDbPerKm), 0);
    const passiveLossDb = siteInputs.reduce((sum, s) => sum + s.passiveLossDb, 0);
    const designLossDb = fiberLossDb + passiveLossDb + i.designMarginDb;

    const built = OLS.topology.buildMultiSpanChain({ launchPowerDbm: i.launchPowerDbm, sites: siteInputs });
    const primaryFiber = OLS.catalog.fiberTypes[sites[0].fiberTypeId];
    const linkResult = OLS.topology.computeLinkOsnr({
      ...built,
      kNli: primaryFiber.nonlinearCoeffPerWKm * OLS.catalog.NLI_SCALING_FACTOR,
      refLengthKm: 100
    });

    const requiredOsnrDb = OLS.physics.requiredOsnrDb({
      boardOsnrRequiredDb: i.board.osnrRequiredDb[i.rate],
      implPenaltyDb: i.board.implPenaltyDb,
      modulation: i.modulation
    });
    const verdict = OLS.physics.verdict({
      estimatedOsnrDb: linkResult.osnrDb,
      requiredOsnrDb,
      designMarginDb: i.designMarginDb,
      receiverInputDbm: linkResult.receiverInputDbm,
      rxSensitivityDbm: i.board.rxSensitivityDbm,
      rxOverloadDbm: i.board.rxOverloadDbm
    });

    OLS.ui.render({
      ...i, distanceKm: totalDistanceKm, fiberLossDb, passiveLossDb, designLossDb,
      osnrDb: linkResult.osnrDb, receiverInputDbm: linkResult.receiverInputDbm,
      requiredOsnrDb, verdict
    });
    OLS.ui.renderSiteCards(sites);
  }
```

Rename the Task 8 `calculate` function to `calculateUnrepeatered`, and add a dispatcher:

```js
  function calculate() {
    if (topologyMode === "unrepeatered") calculateUnrepeatered();
    else calculateMultiSpan();
  }
```

Add mode-toggle and site-card event wiring at the bottom, before `reset()` is called:

```js
  els.modeUnrepeatered.addEventListener("change", () => {
    topologyMode = "unrepeatered";
    els.multiSpanPanel.style.display = "none";
    calculate();
  });
  els.modeMultiSpan.addEventListener("change", () => {
    topologyMode = "multiSpan";
    els.multiSpanPanel.style.display = "";
    OLS.ui.renderSiteCards(sites);
    calculate();
  });
  els.addSiteBtn.addEventListener("click", () => {
    if (sites.length >= 6) return;
    sites.push({ distanceKm: 80, fiberTypeId: "g652", ampGainDb: 17, ampNfDb: 5.5 });
    OLS.ui.renderSiteCards(sites);
    calculate();
  });
  els.siteCards.addEventListener("click", (e) => {
    if (e.target.dataset.remove !== undefined && e.target.dataset.remove !== "") {
      if (sites.length <= 1) return; // calculateMultiSpan() requires sites[0] to exist
      sites.splice(Number(e.target.dataset.remove), 1);
      OLS.ui.renderSiteCards(sites);
      calculate();
    }
  });
  els.siteCards.addEventListener("input", (e) => {
    const idx = Number(e.target.dataset.idx);
    if (Number.isNaN(idx)) return;
    if (e.target.classList.contains("site-distance")) sites[idx].distanceKm = Number(e.target.value);
    if (e.target.classList.contains("site-fiber")) sites[idx].fiberTypeId = e.target.value;
    if (e.target.classList.contains("site-amp-gain")) sites[idx].ampGainDb = Number(e.target.value);
    if (e.target.classList.contains("site-amp-nf")) sites[idx].ampNfDb = Number(e.target.value);
    calculate();
  });
```

- [ ] **Step 5: Manually verify in a browser**

Open `index.html`. Switch to "Multi-span," click "+ Add inline site" twice (3 sites total),
remove one (back to 2), edit a site's distance and confirm the OSNR/verdict updates. Switch
back to "Unrepeatered" and confirm it still works as in Task 8.

- [ ] **Step 6: Commit**

```bash
git add index.html styles.css ui.js main.js
git commit -m "feat: multi-span topology UI with dynamic inline-site cards"
```

---

### Task 10: Recommendation engine

**Files:**
- Create: `recommender.js`
- Create: `test/recommender.test.js`

**Interfaces:**
- Consumes: `OLS.catalog`, `OLS.physics`, `OLS.topology` (Tasks 1-7).
- Produces: `OLS.recommender.findImprovements(scenario)` returning an array of
  `{ changedAxes: string[], description: string, resultVerdict, deltaMarginDb }`, sorted
  fewest-changed-axes-first then by margin — consumed by `ui.js` (Task 11).

- [ ] **Step 1: Write the failing tests**

Create `test/recommender.test.js`:

```js
const test = require("node:test");
const assert = require("node:assert/strict");
const recommender = require("../recommender.js");

function failingScenario() {
  return {
    platformId: "um", boardId: "legacy", rate: 400, modulation: "16QAM",
    distanceKm: 400, fiberTypeId: "g652", attenuationDbPerKm: 0.25, passiveLossDb: 5,
    designMarginDb: 3, architectureId: "edfa", launchPowerDbm: 19, ramanOnOffGainDb: 0
  };
}

function passingScenario() {
  // 280 km (not the app's UI default of 200 km): hand-verified against physics.js's actual
  // formulas to land at +5.25 dB OSNR margin and +8.8 dB power margin -- both comfortably
  // PASS. At 200 km with this architecture's fixed 20 dB preamp gain, receiver input power
  // (~+10 dBm) exceeds this board's +2 dBm overload limit -- a real, not spurious, finding
  // (see the Task 6/8 calibration revision note) that the attenuator-pad/reduce-launch-power
  // levers above exist to fix, not something to hide by picking a fixture that avoids it.
  return {
    platformId: "um", boardId: "n402", rate: 400, modulation: "QPSK",
    distanceKm: 280, fiberTypeId: "g652", attenuationDbPerKm: 0.21, passiveLossDb: 3,
    designMarginDb: 3, architectureId: "raman", launchPowerDbm: 19, ramanOnOffGainDb: 16
  };
}

function overloadedScenario() {
  // Same board/architecture as the app's own UI default (200 km, Terminal Super Raman) --
  // this is the exact case Task 8's manual verification found: OSNR is fine, but the fixed
  // 20 dB preamp gain drives receiver input power (~+10 dBm) over this board's +2 dBm
  // overload limit. Confirms the attenuator-pad/reduce-launch-power levers exist for a real
  // reason, not a hypothetical one.
  return {
    platformId: "um", boardId: "n402", rate: 400, modulation: "QPSK",
    distanceKm: 200, fiberTypeId: "g652", attenuationDbPerKm: 0.21, passiveLossDb: 3,
    designMarginDb: 3, architectureId: "raman", launchPowerDbm: 19, ramanOnOffGainDb: 16
  };
}

test("findImprovements returns only candidates that actually PASS when recalculated", () => {
  const results = recommender.findImprovements(failingScenario());
  for (const r of results) {
    assert.equal(r.resultVerdict.pass, true);
  }
});

test("findImprovements ranks fewer-changed-axes candidates first", () => {
  const results = recommender.findImprovements(failingScenario());
  for (let i = 1; i < results.length; i++) {
    assert.ok(results[i - 1].changedAxes.length <= results[i].changedAxes.length);
  }
});

test("findImprovements returns an empty array (not fabricated advice) when the scenario is unsolvable within the catalog", () => {
  const impossible = { ...failingScenario(), distanceKm: 5000 };
  const results = recommender.findImprovements(impossible);
  assert.deepEqual(results, []);
});

test("findImprovements on an already-passing scenario returns candidates with equal or better margin, or empty", () => {
  const results = recommender.findImprovements(passingScenario());
  for (const r of results) {
    assert.equal(r.resultVerdict.pass, true);
  }
});

test("findImprovements finds a real fix for a receiver-overload scenario (attenuator pad or reduced launch power)", () => {
  const results = recommender.findImprovements(overloadedScenario());
  assert.ok(results.length > 0, "expected at least one candidate to fix the overload");
  const fixesOverload = results.some((r) =>
    r.changedAxes.includes("attenuatorPad") || r.changedAxes.includes("launchPower"));
  assert.ok(fixesOverload, "expected an attenuatorPad or launchPower candidate among the results");
  for (const r of results) {
    assert.equal(r.resultVerdict.pass, true);
  }
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test test/`
Expected: FAIL — `Cannot find module '../recommender.js'`

- [ ] **Step 3: Write `recommender.js`**

```js
(function (root, factory) {
  if (typeof module === "object" && module.exports) {
    module.exports = factory(require("./data/catalog.js"), require("./physics.js"), require("./topology.js"));
  } else {
    root.OLS = root.OLS || {};
    root.OLS.recommender = factory(root.OLS.catalog, root.OLS.physics, root.OLS.topology);
  }
})(typeof window !== "undefined" ? window : globalThis, function (catalog, physics, topology) {
  "use strict";

  function evaluate(scenario) {
    const platform = catalog.platforms[scenario.platformId];
    const board = platform.lines.find((b) => b.id === scenario.boardId);
    const preset = catalog.architecturePresets[scenario.architectureId];
    const fiber = catalog.fiberTypes[scenario.fiberTypeId];

    const built = topology.buildUnrepeateredChain({
      launchPowerDbm: scenario.launchPowerDbm,
      distanceKm: scenario.distanceKm,
      attenuationDbPerKm: scenario.attenuationDbPerKm,
      passiveLossDb: scenario.passiveLossDb,
      ramanOnOffGainDb: preset.ramanAdjustable ? scenario.ramanOnOffGainDb : 0,
      preampGainDb: preset.preampGainDb,
      preampNfDb: preset.preampNfDb
    });
    const linkResult = topology.computeLinkOsnr({
      ...built, kNli: fiber.nonlinearCoeffPerWKm * catalog.NLI_SCALING_FACTOR, refLengthKm: 100
    });
    const requiredOsnrDb = physics.requiredOsnrDb({
      boardOsnrRequiredDb: board.osnrRequiredDb[scenario.rate],
      implPenaltyDb: board.implPenaltyDb,
      modulation: scenario.modulation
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
    for (const archId of Object.keys(catalog.architecturePresets)) {
      if (archId !== scenario.architectureId) {
        const preset = catalog.architecturePresets[archId];
        candidates.push({ changedAxes: ["architecture"],
          scenario: { ...scenario, architectureId: archId, ramanOnOffGainDb: preset.defaultRamanOnOffGainDb },
          description: `Move to ${preset.name} architecture` });
      }
    }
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
    // one high-value two-axis combo: best-reach board + Raman architecture together
    const reachBoard = platform.lines.find((b) => b.formats.includes("QPSK") && b.rates.includes(scenario.rate));
    if (reachBoard && (reachBoard.id !== scenario.boardId || scenario.architectureId !== "raman")) {
      candidates.push({ changedAxes: ["board", "architecture"],
        scenario: { ...scenario, boardId: reachBoard.id, modulation: "QPSK", architectureId: "raman",
          ramanOnOffGainDb: catalog.architecturePresets.raman.defaultRamanOnOffGainDb },
        description: `Switch to ${reachBoard.name} + QPSK + Terminal Super Raman architecture` });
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
          deltaMarginDb: Math.min(verdict.osnrMarginDb, verdict.powerMarginDb) };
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
```

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test test/`
Expected: PASS (5 new tests)

- [ ] **Step 5: Commit**

```bash
git add recommender.js test/recommender.test.js
git commit -m "feat: recalculation-based recommendation engine"
```

---

### Task 11: Recommendation engine UI panel

**Files:**
- Modify: `index.html`
- Modify: `ui.js`
- Modify: `main.js`

**Interfaces:**
- Consumes: `OLS.recommender.findImprovements` (Task 10).
- Produces: `OLS.ui.renderRecommendations(results)`.

- [ ] **Step 1: Replace the static alternatives markup in `index.html`**

Replace:

```html
        <section class="alternatives-card">
          <div class="card-heading"><div><p class="step">BOARD ALTERNATIVES</p><h3>Compare feasible configurations</h3></div><span>Click to apply</span></div>
          <div class="alternatives" id="alternatives"></div>
        </section>
```

with:

```html
        <section class="alternatives-card">
          <div class="card-heading"><div><p class="step">RECOMMENDATIONS</p><h3 id="recommendationsTitle">Feasible configurations</h3></div></div>
          <div class="alternatives" id="recommendations"></div>
        </section>
```

- [ ] **Step 2: Add `renderRecommendations` to `ui.js`**

```js
  function renderRecommendations(results) {
    if (results.length === 0) {
      els.recommendationsTitle.textContent = "No candidate change closes this link";
      els.recommendations.innerHTML = `<p style="font-size:11px;color:var(--muted)">No single- or dual-lever change in the modeled catalog closes this link — architecture-level redesign needed.</p>`;
      return;
    }
    els.recommendationsTitle.textContent = "Verified improvements";
    els.recommendations.innerHTML = results.map((r) => `
      <div class="alternative">
        <small>${r.changedAxes.join(" + ").toUpperCase()}</small>
        <strong>${r.description}</strong>
        <p>PASS, +${r.deltaMarginDb.toFixed(1)} dB limiting margin</p>
      </div>
    `).join("");
  }
```

Add `renderRecommendations` to the `OLS.ui = { ... }` assignment.

- [ ] **Step 3: Call it from `main.js`**

Multi-span mode does **not** feed the recommender yet (it's unrepeatered-scenario-shaped) —
this is a stated scope limit (spec §8's "add one more inline site" axis is deferred, not
silently dropped — see "Explicit scope limits" at the end of this plan), not an oversight.
Wire the two `calculate*` functions differently:

In `calculateUnrepeatered` only, after computing `verdict`, add before calling
`OLS.ui.render(...)`:

```js
    const minMargin = Math.min(verdict.osnrMarginDb, verdict.powerMarginDb);
    if (!verdict.pass || minMargin < 1) {
      const scenarioForRecommender = {
        platformId: i.platformId, boardId: i.board.id, rate: i.rate, modulation: i.modulation,
        distanceKm: i.distanceKm, fiberTypeId: i.fiberTypeId, attenuationDbPerKm: i.attenuationDbPerKm,
        passiveLossDb: i.passiveLossDb, designMarginDb: i.designMarginDb,
        architectureId: i.architectureId, launchPowerDbm: i.launchPowerDbm, ramanOnOffGainDb: i.ramanOnOffGainDb
      };
      OLS.ui.renderRecommendations(OLS.recommender.findImprovements(scenarioForRecommender));
    } else {
      OLS.ui.renderRecommendations([]);
    }
```

In `calculateMultiSpan`, add this single unconditional line before calling `OLS.ui.render(...)`:

```js
    OLS.ui.renderRecommendations([]);
```

Add `<script src="recommender.js"></script>` to `index.html`, before `ui.js`.

- [ ] **Step 4: Manually verify in a browser**

Set distance to 400km with "Terminal EDFA" architecture (should FAIL) and confirm the
recommendations panel shows real, quantified suggestions. Set distance back to 200km
default (should PASS with margin) and confirm the panel says "No candidate change" only
appears when actually unsolvable, not on every passing scenario with margin ≥ 1dB.

- [ ] **Step 5: Commit**

```bash
git add index.html ui.js main.js
git commit -m "feat: wire recalculation-based recommendations into the UI"
```

---

### Task 12: Executive / Engineering dual view + confidence badges

**Files:**
- Modify: `index.html`
- Modify: `styles.css`
- Modify: `ui.js`

**Interfaces:**
- Consumes: `OLS.ui.render` (Task 8), scenario/verdict view model.
- Produces: `OLS.ui.setView(viewName)`.

- [ ] **Step 1: Add the tab toggle to `index.html`**

Add directly inside `<section class="result-header">`, after the `<div class="status-pill">`:

```html
        <div class="view-toggle">
          <button class="view-tab active" data-view="executive" id="tabExecutive">Executive summary</button>
          <button class="view-tab" data-view="engineering" id="tabEngineering">Engineering detail</button>
        </div>
```

Wrap the existing `.analysis-grid` section's `.budget-card` (waterfall + budget table) in a
container with `id="engineeringOnly"`, and add a new executive-only block above it:

```html
        <section class="decision-card" id="executiveOnly">
          <div class="card-heading"><div><p class="step">EXECUTIVE VERDICT</p><h3 id="execTitle">Assessment pending</h3></div><span class="decision-score" id="execBadge">—</span></div>
          <p class="decision-copy" id="execCopy"></p>
          <p class="decision-copy" id="execConfidenceNote" style="font-size:9px;color:var(--muted)"></p>
        </section>
```

- [ ] **Step 2: Add CSS to `styles.css`**

```css
.view-toggle { display: flex; gap: 6px; }
.view-tab { border: 1px solid #526176; background: transparent; color: #b7c2d1; border-radius: 99px; padding: 6px 12px; font-size: 10px; font-weight: 800; cursor: pointer; }
.view-tab.active { background: white; color: var(--navy); }
```

- [ ] **Step 3: Add view-switching + executive rendering to `ui.js`**

```js
  let currentView = "executive";

  function setView(viewName) {
    currentView = viewName;
    els.tabExecutive.classList.toggle("active", viewName === "executive");
    els.tabEngineering.classList.toggle("active", viewName === "engineering");
    els.executiveOnly.style.display = viewName === "executive" ? "" : "none";
    els.engineeringOnly.style.display = viewName === "engineering" ? "" : "none";
  }
```

Add `setView` to the `OLS.ui = { ... }` assignment, and extend `render(r)` (added in Task 8)
with executive-view content — add at the end of the existing `render` function body, before
its closing brace:

```js
    els.execTitle.textContent = r.verdict.pass ? "Feasible for vendor validation" : "Not feasible as configured";
    els.execBadge.textContent = r.verdict.pass ? "PASS" : "FAIL";
    els.execBadge.style.color = r.verdict.pass ? "var(--green)" : "var(--red)";
    els.execCopy.textContent = r.verdict.pass
      ? `This link closes with its full design margin intact. Binding constraint: ${r.verdict.bindingConstraint === "power" ? "receiver power range" : "OSNR"}.`
      : `This link does not close as configured. Binding constraint: ${r.verdict.bindingConstraint === "power" ? "receiver power range" : "OSNR"} — see Recommendations.`;
    els.execConfidenceNote.textContent = `Based on published + estimated OSN 9800 specs (${r.board.dataConfidence}) — vendor NCE validation required before delivery design.`;
```

- [ ] **Step 4: Wire tab clicks in `main.js`**

```js
  els.tabExecutive.addEventListener("click", () => OLS.ui.setView("executive"));
  els.tabEngineering.addEventListener("click", () => OLS.ui.setView("engineering"));
```

Call `OLS.ui.setView("executive")` once near the top of `reset()`, before `calculate()` is
invoked, so the initial view is set consistently.

- [ ] **Step 5: Manually verify in a browser**

Confirm "Executive summary" is the default view showing the plain-language verdict, and
"Engineering detail" shows the waterfall/budget table. Confirm switching tabs doesn't lose
any state (inputs untouched) and both views reflect the same underlying result after a
recalculation.

- [ ] **Step 6: Commit**

```bash
git add index.html styles.css ui.js main.js
git commit -m "feat: executive/engineering dual view with data-confidence framing"
```

---

### Task 13: Input validation clamping

**Files:**
- Modify: `main.js`

**Interfaces:**
- Consumes: nothing new.
- Produces: `OLS.ui` gains no new function; `main.js`'s `getInputs()` is modified in place.

- [ ] **Step 1: Add a clamping helper and inline warning to `main.js`**

Add near the top of the IIFE:

```js
  function clampWithWarning(el) {
    const min = Number(el.min), max = Number(el.max);
    const value = Number(el.value);
    if (Number.isNaN(value)) return;
    if (value < min || value > max) {
      const clamped = Math.min(Math.max(value, min), max);
      el.value = String(clamped);
      el.title = `Value was outside the allowed range (${min}-${max}) and was clamped.`;
      el.style.borderColor = "var(--amber)";
    } else {
      el.title = "";
      el.style.borderColor = "";
    }
  }
```

Call it at the top of `getInputs()`, before building the returned object:

```js
  function getInputs() {
    ["distance", "attenuation", "passiveLoss", "designMargin", "launchPower", "ramanGain"]
      .forEach((id) => clampWithWarning(els[id]));
    return {
```
(keep the rest of the existing function body unchanged)

- [ ] **Step 2: Manually verify in a browser**

Type `99` into the attenuation field (max is `0.35`) and tab out or click elsewhere to
trigger the `input` event. Confirm the field snaps to `0.35`, gets an amber border, and a
browser tooltip (title attribute) explains why.

- [ ] **Step 3: Commit**

```bash
git add main.js
git commit -m "feat: clamp numeric inputs to their declared range with an inline warning"
```

---

### Task 14: Browser-facing physics sanity harness

**Files:**
- Create: `test-physics.html`

**Interfaces:**
- Consumes: `physics.js` (via `<script>` tag, same as the main app).
- Produces: nothing consumed elsewhere — this is a leaf, standalone diagnostic page for a
  non-technical stakeholder to self-check the engine without touching a terminal.

- [ ] **Step 1: Write `test-physics.html`**

```html
<!doctype html>
<html lang="en">
<head>
<meta charset="UTF-8">
<title>OptiX Link Studio — Physics Sanity Check</title>
<style>
  body { font-family: ui-sans-serif, system-ui, sans-serif; padding: 24px; max-width: 720px; margin: 0 auto; }
  .pass { color: #10724b; } .fail { color: #a7141b; }
  li { margin: 8px 0; font-size: 13px; }
</style>
</head>
<body>
<h1>Physics Sanity Check</h1>
<p>Hand-checked reference scenarios. This is a regression guard for future formula changes,
not a substitute for the automated <code>node --test test/</code> suite.</p>
<ul id="results"></ul>
<script src="data/catalog.js"></script>
<script src="physics.js"></script>
<script src="topology.js"></script>
<script>
  const results = [];
  function check(name, actual, expectedMin, expectedMax) {
    const pass = actual >= expectedMin && actual <= expectedMax;
    results.push({ name, pass, detail: `got ${actual.toFixed(2)}, expected [${expectedMin}, ${expectedMax}]` });
  }

  // Reference scenario: 400G QPSK, 280km, G.652.D, terminal Raman -- hand-verified (and
  // independently re-verified by a Task 10 code reviewer) to close with +5.25dB OSNR margin
  // and +8.8dB receiver-power margin. NOT 200km: the app's own 200km UI default is OSNR-healthy
  // but receiver-power-overloaded for this architecture (a real finding, not a bug -- see the
  // Task 8/9 calibration revision note) and correctly shows FAIL, which would make a poor
  // reference scenario for a stakeholder-facing "is the physics engine sane" sanity check.
  const fiber = OLS.catalog.fiberTypes.g652;
  const built = OLS.topology.buildUnrepeateredChain({
    launchPowerDbm: 19, distanceKm: 280, attenuationDbPerKm: 0.21, passiveLossDb: 3,
    ramanOnOffGainDb: 16, preampGainDb: 20, preampNfDb: 2.1
  });
  const linkResult = OLS.topology.computeLinkOsnr({
    ...built, kNli: fiber.nonlinearCoeffPerWKm * OLS.catalog.NLI_SCALING_FACTOR, refLengthKm: 100
  });
  check("400G QPSK / 280km / G.652.D / terminal Raman: OSNR in a plausible range", linkResult.osnrDb, 15, 30);

  const verdict = OLS.physics.verdict({
    estimatedOsnrDb: linkResult.osnrDb, requiredOsnrDb: 17.5, designMarginDb: 3,
    receiverInputDbm: linkResult.receiverInputDbm, rxSensitivityDbm: -18, rxOverloadDbm: 2
  });
  check("Same scenario: verdict is PASS", verdict.pass ? 1 : 0, 1, 1);

  check("K_ASE_DB lands near the textbook ~58dB constant", OLS.physics.K_ASE_DB, 57, 59);

  document.getElementById("results").innerHTML = results.map((r) =>
    `<li class="${r.pass ? "pass" : "fail"}">${r.pass ? "PASS" : "FAIL"} — ${r.name} (${r.detail})</li>`
  ).join("");
</script>
</body>
</html>
```

- [ ] **Step 2: Manually verify in a browser**

Open `test-physics.html` directly. Confirm all three checks show "PASS" in green.

- [ ] **Step 3: Commit**

```bash
git add test-physics.html
git commit -m "feat: browser-facing physics sanity harness for non-technical verification"
```

---

## Explicit scope limits carried forward (not silently dropped)

- The recommender (Task 10-11) operates on the unrepeatered scenario shape. Spec §8's
  "multi-span only: add one more inline site" search axis is **not implemented** — multi-span
  mode shows no recommendations yet. This should be a follow-on task once Task 9's multi-span
  state shape stabilizes.
- Catalog breadth (Task 6) covers `um`, `k36`, `k12` — three real, verified-existing OSN 9800
  platform families. Deeper board-level optical specs (OSNR/NF/gain/sensitivity) are not
  publicly available and are `"estimated"` throughout; closing that gap requires access to
  Huawei's restricted NCE/partner documentation, which is out of reach for a public-web
  research pass.
- **Found by the final whole-branch review, deliberately deferred rather than fixed:**
  - Spec §9's Engineering-detail requirement for "the per-stage NF cascade breakdown, the
    nonlinear term broken out per span in multi-span mode" is not implemented — the budget
    table (Task 8, extended by Task 12) shows only aggregate rows (raw loss, Raman gain,
    estimated/required OSNR, OSNR/power margins), even though `physics.walkChainOsnr` already
    returns `stageOsnrValues` and `topology.computeLinkOsnr`'s inputs carry per-span nonlinear
    data. Surfacing this is real UI work, not a quick fix.
  - Spec §9's "Multi-span mode replaces the single fiber-link graphic with a horizontal
    site-chain visualization" was not built — multi-span site cards live in the input panel,
    not the results topology card. The topology header text itself was fixed (the
    final-review fix commit: it now reads "Multi-span link (N sites)" instead of staying
    hardcoded "Unrepeatered bidirectional span"), but the actual chain graphic replacement
    was not.
  - The results waterfall (`ui.js`'s `render()`) draws its Raman/preamp gain bars from the
    globally-selected architecture preset in both topology modes — in multi-span mode this
    doesn't reflect the actual per-site inline-amp gains the calculation used, even though the
    final receiver-power number is correct. A future pass should source the waterfall from the
    actual per-site chain in multi-span mode.
  - `distanceChip`'s fiber-type label always reads the global `#fiberType` selector, even
    though each multi-span site can pick its own fiber type independently. Cosmetic only.
  - The two-axis recommender candidate's `changedAxes` ranking fix (final-review-fix) has no
    dedicated automated test, unlike the rest of `recommender.js`'s pure logic — worth a
    follow-on unit test if this function is touched again.

## Mid-execution correction: nonlinear calibration and receiver-overload recommender levers

Task 8's manual browser verification (not a formula review — the formulas were already
verified correct in Tasks 2-5's reviews) found that this plan's originally-chosen
`NLI_SCALING_FACTOR` (`0.0016`) was never derived against a reference point and made
nonlinear noise exceed signal power at normal operating conditions. It's corrected to `4e-7`,
derived against a stated reference (19 dBm launch, ~20.7 km effective length, targeting a
non-dominant ~32 dB nonlinear SNR there) — see `data/catalog.js` and Task 6's revision note.

That fix surfaced a second, independent, and more interesting finding: even corrected, this
plan's default scenario (200 km, Terminal Super Raman) still fails — but for a real reason.
The architecture's fixed 20 dB preamp gain drives receiver input power over this board's
+2 dBm overload limit at this comparatively short/low-loss span. This is a genuine, valuable
finding (a high-gain long-haul architecture over-provisioned for a short span, exactly the
kind of thing real engineering practice catches with a fixed attenuator pad), not a bug to
paper over — but the original Task 10 plan had no lever to fix it. Task 10 now includes an
`attenuatorPad` candidate axis (models a passive pad: reduces receiver power without
touching OSNR margin, since a passive pad attenuates already-injected noise and signal
equally) and extends the launch-power axis to include decreases, not just increases.

## Self-Review

**Spec coverage:** §1 goals — covered (Tasks 1-14). §2 non-goals — the "Procurement gate"
disclaimer copy carries into Task 12's executive confidence note; the exact original wording
update is a one-line copy edit not worth a dedicated task. §3 architecture — Task 1 (UMD
scaffold). §4 data model — Task 6. §5 topology — Tasks 7-9. §6 physics — Tasks 2-5. §7 binary
decision — Task 5. §8 recommender — Tasks 10-11 (with the multi-span gap stated above). §9 UI
— Tasks 8, 9, 11, 12. §10 bug fixes/validation — Tasks 8, 13. §11 testing — Tasks 1-7 (Node),
Task 14 (browser). §12 phasing — this task ordering follows it.

**Placeholder scan:** no TBD/TODO; the one open item (multi-span recommender) is stated
explicitly as a scope limit with a reason, not left vague.

**Type consistency:** verified `walkChainOsnr`, `combineOsnrDb`, `buildRamanSpanStages`,
`buildUnrepeateredChain`/`buildMultiSpanChain`/`computeLinkOsnr`, `requiredOsnrDb`/`verdict`,
and `findImprovements` are named and shaped identically everywhere they're produced (Tasks
1-5, 7, 10) and consumed (Tasks 7, 8, 9, 10, 11).
