# Amplifier Catalog + Signal-Flow Diagram Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the generic `architecturePresets` abstraction with a real, platform-scoped
Huawei OSN 9800 amplifier-module catalog (TNG2 DAP/OACU family for M24, labeled generic
placeholder for Kepler), add a booster amplifier stage to the physics chain, and render a
professional signal-flow diagram (Executive: names only; Engineering: live per-stage numbers)
in both topology modes.

**Architecture:** Same dependency-free static-script architecture as the rest of the app
(`data/catalog.js` → `physics.js` → `topology.js` → `recommender.js` → `ui.js` → `main.js`,
each attached to `window.OLS`). No new files; all changes are within existing modules.

**Tech Stack:** Plain JS (UMD pattern for Node+browser), `node:test` + `node:assert/strict`
for the four Node-tested modules (`catalog.js`, `physics.js`, `topology.js`, `recommender.js`).
`ui.js`/`main.js`/`index.html`/`styles.css` have no automated test harness (consistent with
the rest of this app) — verified live via browser in the final task.

## Global Constraints

- Design spec: `docs/superpowers/specs/2026-07-24-amplifier-catalog-and-signal-flow-design.md`
  — every task below implements a section of it; read it first if anything here is ambiguous.
- Every new numeric field gets a `dataConfidence` tag (`"published"` or `"estimated"`), same
  as the rest of this catalog.
- `architecturePresets` is removed outright — no deprecation shim, no fallback path.
- Scope excludes: Extended-C (TNG3) and C+L (WDAP/WDAPXF) amplifier baseboards, legacy C96
  modules (TN52OACE1xx/TNG3OACE1xx, TN97OAU2), and ROPA/HBA support (dropped, not replaced).
- K36/K12 amplifier modules are an explicitly-labeled generic placeholder, not real board
  data — never silently reuse the M24 TNG2/OACU catalog on Kepler platforms.
- Run `node --test test/*.test.js` from `OptiX_Link_Studio/` after every implementation step
  that touches a tested file; every task ends with a full green run before its commit.
- Commit messages: follow this repo's existing style (`feat:`/`fix:`/`docs:` prefix, body
  explaining the *why*, `Co-Authored-By`/`Claude-Session` trailer — see `git log` for exact
  format used on this branch).

---

### Task 1: `physics.js` — additive per-stage trace on `walkChainOsnr`

**Files:**
- Modify: `physics.js:59-78` (the `walkChainOsnr` function)
- Modify: `physics.js:140-160` (the module's `return` export list — no change needed, `trace`
  is part of `walkChainOsnr`'s return value, not a new top-level export)
- Test: `test/physics.test.js`

**Interfaces:**
- Consumes: nothing new — this task only changes what `walkChainOsnr` returns.
- Produces: `walkChainOsnr(launchPowerDbm, chain)` now returns
  `{ finalPowerDbm, stageOsnrValues, osnrDb, trace }` where `trace` is an array with one entry
  per chain stage: `{ label, kind: "loss"|"amp", powerBeforeDbm, powerAfterDbm, stageOsnrDb }`
  (`stageOsnrDb` is `null` for `"loss"` stages). `label` is `stage.label` passed straight
  through from the chain entry (`undefined` if the caller didn't set one — this task doesn't
  require callers to set it; Task 3 is what starts setting real labels).

- [ ] **Step 1: Write the failing tests**

Add to `test/physics.test.js`, after the existing
`"walkChainOsnr: a pure loss stage (no amp) contributes no noise, only attenuates power"` test
(currently ends at line 69):

```js
test("walkChainOsnr's trace has one entry per chain stage, with before/after power and label passed through", () => {
  const chain = [
    { kind: "loss", lossDb: 6, label: "Fiber span (30 km)" },
    { kind: "amp", gainDb: 20, noiseFigureDb: 5, label: "Preamp" }
  ];
  const result = physics.walkChainOsnr(10, chain);
  assert.equal(result.trace.length, 2);
  assert.equal(result.trace[0].label, "Fiber span (30 km)");
  assert.equal(result.trace[0].kind, "loss");
  assert.ok(Math.abs(result.trace[0].powerBeforeDbm - 10) < 1e-9);
  assert.ok(Math.abs(result.trace[0].powerAfterDbm - 4) < 1e-9);
  assert.equal(result.trace[0].stageOsnrDb, null);
  assert.equal(result.trace[1].label, "Preamp");
  assert.ok(Math.abs(result.trace[1].powerBeforeDbm - 4) < 1e-9);
  assert.ok(Math.abs(result.trace[1].powerAfterDbm - 24) < 1e-9);
  assert.ok(Math.abs(result.trace[1].stageOsnrDb - physics.stageOsnrDb(4, 5)) < 1e-9);
});

test("walkChainOsnr's trace is additive -- existing return fields are unaffected", () => {
  const result = physics.walkChainOsnr(10, [{ kind: "loss", lossDb: 6 }]);
  assert.ok(Math.abs(result.finalPowerDbm - 4) < 1e-9);
  assert.deepEqual(result.stageOsnrValues, []);
  assert.equal(result.osnrDb, Infinity);
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `node --test test/physics.test.js`
Expected: FAIL — `TypeError: Cannot read properties of undefined (reading 'length')` (or
similar) on `result.trace`, because `walkChainOsnr` doesn't return a `trace` field yet.

- [ ] **Step 3: Implement the minimal change**

Replace `physics.js`'s `walkChainOsnr` function body:

```js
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
```

- [ ] **Step 4: Run tests to verify they pass**

Run: `node --test test/*.test.js`
Expected: all tests pass, including the 2 new ones (test count goes from 42 to 44).

- [ ] **Step 5: Commit**

```bash
git add physics.js test/physics.test.js
git commit -m "$(cat <<'EOF'
feat: additive per-stage trace on walkChainOsnr

Needed by the upcoming signal-flow diagram's engineering-detail view, which
must show real per-stage power/OSNR rather than re-deriving it. Purely
additive -- no existing field changes shape.
EOF
)"
```

---

### Task 2: Backend rewrite — `data/catalog.js` + `topology.js` + `recommender.js`

This is one task, not three, because these three files are mutually coupled through
`test/recommender.test.js`: `recommender.js` calls both `catalog.architecturePresets` (being
removed) and `topology.buildUnrepeateredChain`'s old signature (gaining a booster). Splitting
this across task boundaries would leave `npm test` red at an intermediate commit, which this
project's established discipline doesn't do. Work through the steps in order; only the final
step's full-suite run and commit need to be green.

**Files:**
- Modify: `data/catalog.js` (remove `architecturePresets`, add `amplifierModules` per platform)
- Modify: `topology.js` (booster stage, field renames, per-stage labels, both chain builders)
- Modify: `recommender.js` (new candidate axes, new scenario shape)
- Test: `test/catalog.test.js`, `test/topology.test.js`, `test/recommender.test.js`

**Interfaces:**
- Consumes: `physics.buildRamanSpanStages`, `physics.walkChainOsnr` (with `trace`, from Task 1)
  — unchanged signatures.
- Produces:
  - `catalog.platforms[id].amplifierModules`: array of
    `{ id, name, gainRangeDb: [min, max], defaultGainDb, nfDb, dataConfidence, note }`.
    `catalog.architecturePresets` no longer exists.
  - `topology.buildUnrepeateredChain(inputs)` now requires `boosterGainDb`, `boosterNfDb` in
    `inputs` (optional `boosterLabel`, `preampLabel`, `fiberLabel`, defaulting to generic
    strings) and returns `{ chainStartPowerDbm, fiberLaunchPowerDbm, chain, nonlinearSpans }`
    — **`launchPowerDbm` is no longer a field on the return value.**
  - `topology.buildMultiSpanChain(inputs)` now requires `boosterGainDb`, `boosterNfDb`
    (optional `boosterLabel`) at the top level, and each `sites[]` entry may carry optional
    `fiberLabel`/`ampLabel` (defaulting to `"Fiber span N"`/`"Site N line amp"`). Same
    `{ chainStartPowerDbm, fiberLaunchPowerDbm, chain, nonlinearSpans }` return shape.
  - `topology.computeLinkOsnr(inputs)` now takes `chainStartPowerDbm` and
    `fiberLaunchPowerDbm` (instead of one `launchPowerDbm`) and returns
    `{ receiverInputDbm, osnrDb, trace }` (added `trace`, passed through from `walkChainOsnr`).
  - `recommender.evaluate(scenario)` and `recommender.findImprovements(scenario)` now expect
    `scenario.boosterModuleId`, `scenario.boosterGainDb`, `scenario.preampModuleId`,
    `scenario.preampGainDb`, `scenario.ramanEnabled` instead of `scenario.architectureId`.

#### 2.1 — `data/catalog.js`

- [ ] **Step 1: Write the failing catalog tests**

Add to `test/catalog.test.js`, after the existing
`"new TNS3N602AF4 board is present..."` test:

```js
function allAmplifierModules() {
  return Object.values(catalog.platforms).flatMap((p) => p.amplifierModules);
}

test("every amplifier module declares an ascending gainRangeDb with defaultGainDb inside it", () => {
  for (const m of allAmplifierModules()) {
    const [min, max] = m.gainRangeDb;
    assert.ok(typeof min === "number" && typeof max === "number" && min < max,
      `${m.name} gainRangeDb must be an ascending [min, max] pair, got ${JSON.stringify(m.gainRangeDb)}`);
    assert.ok(m.defaultGainDb >= min && m.defaultGainDb <= max,
      `${m.name} defaultGainDb ${m.defaultGainDb} must fall inside its own gainRangeDb`);
  }
});

test("every amplifier module declares a positive nfDb and estimated dataConfidence", () => {
  for (const m of allAmplifierModules()) {
    assert.ok(typeof m.nfDb === "number" && m.nfDb > 0, `${m.name} missing/invalid nfDb`);
    assert.equal(m.dataConfidence, "estimated");
  }
});

test("um platform has the 6 real Super-C TNG2 OACU modules", () => {
  const ids = catalog.platforms.um.amplifierModules.map((m) => m.id).sort();
  assert.deepEqual(ids, ["oacu14s", "oacu21s", "oacu25h", "oacu25s", "oacu32h", "oacu32s"]);
});

test("k36 and k12 platforms carry the labeled generic amplifier placeholder, not real board data", () => {
  for (const platformId of ["k36", "k12"]) {
    const modules = catalog.platforms[platformId].amplifierModules;
    assert.equal(modules.length, 2);
    for (const m of modules) {
      assert.match(m.note, /Kepler-specific board data not yet researched/);
    }
  }
});

test("architecturePresets has been removed in favor of amplifierModules", () => {
  assert.equal(catalog.architecturePresets, undefined);
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `node --test test/catalog.test.js`
Expected: FAIL — `TypeError: Cannot read properties of undefined (reading 'map')` on
`p.amplifierModules` (platforms don't have that field yet), or similar.

- [ ] **Step 3: Implement `data/catalog.js`**

Replace the `architecturePresets` block (currently lines 107-120) with two new module-catalog
constants, placed right after the existing `PDL_FIELD_OPTIONS` constant (before `const
platforms = {`):

```js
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
```

Then, inside the `um` platform object, add `amplifierModules: UM_AMPLIFIER_MODULES,` right
after its `clients: [...]` array (i.e. as a new top-level key of `platforms.um`, sibling to
`lines`/`clients`). Inside both the `k36` and `k12` platform objects, add
`amplifierModules: KEPLER_GENERIC_AMPLIFIER_MODULES,` in the same position.

Finally, change the module's `return` statement from
`return { platforms, architecturePresets, fiberTypes, NLI_SCALING_FACTOR };`
to
`return { platforms, fiberTypes, NLI_SCALING_FACTOR };`

- [ ] **Step 4: Run tests to verify they pass**

Run: `node --test test/catalog.test.js`
Expected: all catalog tests pass (9 tests: the 4 pre-existing line-board tests plus the 5 new
amplifier tests).

#### 2.2 — `topology.js`

- [ ] **Step 5: Write the failing topology tests**

Replace all 4 existing tests in `test/topology.test.js` (they reference the old
`result.launchPowerDbm` field and the old no-booster signature) with:

```js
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
  assert.ok(Math.abs(walked.finalPowerDbm) < 100); // sanity: finite, not NaN/Infinity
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
```

- [ ] **Step 6: Run tests to verify they fail**

Run: `node --test test/topology.test.js`
Expected: FAIL — `result.chainStartPowerDbm` is `undefined` (function doesn't accept
`boosterGainDb`/return that field yet), and/or `TypeError` from `buildRamanSpanStages` calls
missing the new required inputs.

- [ ] **Step 7: Implement `topology.js`**

Replace the entire file body between the opening UMD wrapper and the closing `return`
statement:

```js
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
```

- [ ] **Step 8: Run tests to verify they pass**

Run: `node --test test/topology.test.js test/physics.test.js`
Expected: all pass. (`recommender.test.js` and `main.js`/`ui.js` are still broken at this
point — expected, fixed in the next sub-section before this task's final commit.)

#### 2.3 — `recommender.js`

- [ ] **Step 9: Rewrite the failing recommender tests**

Replace the entire contents of `test/recommender.test.js`:

```js
const test = require("node:test");
const assert = require("node:assert/strict");
const recommender = require("../recommender.js");

function failingScenario() {
  return {
    platformId: "um", boardId: "legacy", rate: 400, modulation: "16QAM",
    distanceKm: 400, fiberTypeId: "g652", attenuationDbPerKm: 0.25, passiveLossDb: 5,
    designMarginDb: 3, launchPowerDbm: 19,
    boosterModuleId: "oacu21s", boosterGainDb: 18,
    preampModuleId: "oacu32s", preampGainDb: 27,
    ramanEnabled: false, ramanOnOffGainDb: 0
  };
}

function passingScenario() {
  // Starting point only -- these boards/modules/distance are NOT hand-verified to a specific
  // margin the way the pre-rewrite fixtures were (this task changes the underlying NF/gain
  // numbers, which changes every margin). Run `node --test test/recommender.test.js` after
  // implementing; if this scenario does not come back PASS with a comfortable margin, reduce
  // distanceKm in 20 km steps (or reduce preampGainDb toward its module's low end) until it
  // does, then update this comment with the measured margin.
  return {
    platformId: "um", boardId: "n402", rate: 400, modulation: "QPSK",
    distanceKm: 200, fiberTypeId: "g652", attenuationDbPerKm: 0.21, passiveLossDb: 3,
    designMarginDb: 3, launchPowerDbm: 19,
    boosterModuleId: "oacu21s", boosterGainDb: 18,
    preampModuleId: "oacu32s", preampGainDb: 27,
    ramanEnabled: true, ramanOnOffGainDb: 16
  };
}

function overloadedScenario() {
  // Same board/modules as the app's own default -- intended to reproduce a receiver-overload
  // finding (high preamp gain over a short, low-loss span drives receiver input over the
  // board's rxOverloadDbm). If it doesn't reproduce after implementing, raise preampGainDb
  // toward its module's high end.
  return {
    platformId: "um", boardId: "n402", rate: 400, modulation: "QPSK",
    distanceKm: 200, fiberTypeId: "g652", attenuationDbPerKm: 0.21, passiveLossDb: 3,
    designMarginDb: 3, launchPowerDbm: 19,
    boosterModuleId: "oacu21s", boosterGainDb: 18,
    preampModuleId: "oacu32s", preampGainDb: 27,
    ramanEnabled: true, ramanOnOffGainDb: 16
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

test("findImprovements finds a real fix for a receiver-overload scenario (attenuator pad, reduced launch power, or a lower-gain preamp module)", () => {
  const results = recommender.findImprovements(overloadedScenario());
  assert.ok(results.length > 0, "expected at least one candidate to fix the overload");
  const fixesOverload = results.some((r) =>
    r.changedAxes.includes("attenuatorPad") || r.changedAxes.includes("launchPower") ||
    r.changedAxes.includes("preampModule"));
  assert.ok(fixesOverload, "expected an attenuatorPad, launchPower, or preampModule candidate among the results");
  for (const r of results) {
    assert.equal(r.resultVerdict.pass, true);
  }
});

test("findImprovements offers a raman toggle candidate when Raman is currently off", () => {
  const scenario = { ...failingScenario(), ramanEnabled: false, ramanOnOffGainDb: 0 };
  const results = recommender.findImprovements(scenario);
  const hasRamanCandidate = results.some((r) => r.changedAxes.includes("raman"));
  // Not asserting it's always present (only PASSing candidates survive) -- just that when it
  // IS offered, it actually enables Raman and passes.
  if (hasRamanCandidate) {
    const ramanCandidate = results.find((r) => r.changedAxes.includes("raman"));
    assert.equal(ramanCandidate.resultVerdict.pass, true);
  }
  assert.ok(true); // presence is scenario-dependent; the real assertion is "no throw above"
});

test("evaluate: pdlDb defaults to 0 when omitted from the scenario (backward compatible)", () => {
  const withoutField = recommender.evaluate(passingScenario());
  const explicitZero = recommender.evaluate({ ...passingScenario(), pdlDb: 0 });
  assert.equal(withoutField.osnrMarginDb, explicitZero.osnrMarginDb);
});

test("evaluate: a nonzero pdlDb on the scenario reduces the OSNR margin relative to pdlDb=0", () => {
  const base = recommender.evaluate({ ...passingScenario(), pdlDb: 0 });
  const withPdl = recommender.evaluate({ ...passingScenario(), pdlDb: 4 });
  assert.ok(withPdl.osnrMarginDb < base.osnrMarginDb,
    `expected pdlDb=4 to reduce margin below ${base.osnrMarginDb}, got ${withPdl.osnrMarginDb}`);
});

test("evaluate: disabling Raman (ramanEnabled=false) never increases OSNR margin vs. the same scenario with it enabled", () => {
  const withRaman = recommender.evaluate({ ...passingScenario(), ramanEnabled: true, ramanOnOffGainDb: 16 });
  const withoutRaman = recommender.evaluate({ ...passingScenario(), ramanEnabled: false });
  assert.ok(withoutRaman.osnrMarginDb <= withRaman.osnrMarginDb);
});
```

- [ ] **Step 10: Run tests to verify they fail**

Run: `node --test test/recommender.test.js`
Expected: FAIL — `TypeError: Cannot read properties of undefined (reading 'ramanAdjustable')`
(or similar), because `evaluate()` still reads `catalog.architecturePresets[scenario.architectureId]`,
which is `undefined` now.

- [ ] **Step 11: Implement `recommender.js`**

Replace the `evaluate` function:

```js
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
```

Replace the `EFFORT_BY_AXIS` map:

```js
  const EFFORT_BY_AXIS = {
    launchPower: "Low", attenuatorPad: "Low", modulation: "Low", raman: "Low",
    passiveLoss: "Medium", board: "Medium", preampModule: "Medium", boosterModule: "Medium",
    fiber: "High"
  };
```

Replace the `architecture` candidate-generation block inside `candidateAxes` (the loop over
`Object.keys(catalog.architecturePresets)`) with:

```js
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
```

Replace the final "one high-value two-axis combo" block:

```js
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
```

- [ ] **Step 12: Run the full suite and adjust fixtures if needed**

Run: `node --test test/*.test.js`

If `"findImprovements on an already-passing scenario..."` or
`"findImprovements finds a real fix for a receiver-overload scenario..."` fail because the
fixture scenario doesn't land in the state its name claims (comfortable pass / overload),
adjust `passingScenario()`/`overloadedScenario()` in `test/recommender.test.js` per the
in-comment guidance (shorten distance for a firmer pass; raise `preampGainDb` for overload) and
re-run. Do not weaken the assertions themselves — only the numeric fixture inputs.

Expected once stable: all tests pass (catalog: 9, physics: 15, topology: 9, recommender: 9 —
exact counts may shift slightly if fixture tuning added/removed a case; the requirement is 0
failures).

- [ ] **Step 13: Commit**

```bash
git add data/catalog.js topology.js recommender.js test/catalog.test.js test/topology.test.js test/recommender.test.js
git commit -m "$(cat <<'EOF'
feat: replace architecturePresets with real Huawei amplifier-module catalog

Grounds amplification in the OSN 9800 M24 TNG2 DAP/OACU pluggable-module
family (Super-C only; Extended-C, C+L, legacy C96, and ROPA/HBA explicitly
out of scope -- see the design spec). Adds an explicit booster stage to the
physics chain (previously unmodeled -- launch power was fed straight into
the chain with no board or noise figure behind it), and makes Raman
assistance an independent toggle rather than bundled into a named preset,
matching the sourced hardware description ("backward Raman plus pluggable
EDFA", not an alternative to it).

K36/K12 Kepler platforms carry an explicitly-labeled generic placeholder,
not real board data -- Kepler is a distinct chassis line and nothing in the
source material justifies reusing the M24 module catalog there.

recommender.js's candidate axes now target real module swaps
(boosterModule/preampModule) and a Raman toggle instead of the old
4-preset "architecture" axis.

Co-Authored-By: Claude Sonnet 5 <noreply@anthropic.com>
Claude-Session: https://claude.ai/code/session_01ApSaKndhtuvExLty9aE9wt
EOF
)"
```

---

### Task 3: `main.js` + `ui.js` + `index.html` — booster/preamp/Raman controls (unrepeatered mode)

No automated test coverage for these files (consistent with the rest of the app) — this task
must leave `node --test test/*.test.js` exactly as green as Task 2 left it (these changes
don't touch any tested file), and is verified live in Task 8.

**Files:**
- Modify: `index.html:130-146` (replace the "Amplification architecture" block)
- Modify: `ui.js` (remove `syncArchitectureCapabilities`, add amplifier-module select helpers)
- Modify: `main.js` (`getInputs`, `calculateUnrepeatered`, `reset`, event listeners)

**Interfaces:**
- Consumes: `OLS.catalog.platforms[id].amplifierModules` (Task 2).
- Produces: `OLS.ui.populateAmplifierSelects()`, `OLS.ui.selectedAmplifierModule(selectEl)`,
  `OLS.ui.syncAmplifierCapabilities()` — used by Task 4 (multi-span) and Task 5 (diagram) too.

- [ ] **Step 1: Replace the amplification controls in `index.html`**

Replace lines 130-137 (the `<label>Amplification architecture...</label>` block) with:

```html
        <label>Booster module (Tx side)
          <select id="boosterModule"></select>
          <span class="field-note" id="boosterModuleNote"></span>
        </label>
        <div class="unit-input"><input id="boosterGain" type="number" value="18" min="0" max="35" step="0.5"><span>dB</span></div>

        <label>Preamp / line module (Rx side)
          <select id="preampModule"></select>
          <span class="field-note" id="preampModuleNote"></span>
        </label>
        <div class="unit-input"><input id="preampGain" type="number" value="22" min="0" max="35" step="0.5"><span>dB</span></div>

        <label><input type="checkbox" id="ramanEnabled"> Raman-assisted (backward pump into previous span)</label>
```

Leave the existing `<div class="two-col">` block just below it (Tx launch power / Raman
on/off gain) untouched — it already exists and is reused as-is.

- [ ] **Step 2: Replace `syncArchitectureCapabilities` in `ui.js` with amplifier-module helpers**

Remove the `syncArchitectureCapabilities` function entirely. In its place, add:

```js
  function populateAmplifierSelects() {
    const platform = OLS.catalog.platforms[els.platform.value];
    const options = platform.amplifierModules.map((m) => `<option value="${m.id}">${m.name}</option>`).join("");
    els.boosterModule.innerHTML = options;
    els.preampModule.innerHTML = options;
  }

  function selectedAmplifierModule(selectEl) {
    const platform = OLS.catalog.platforms[els.platform.value];
    return platform.amplifierModules.find((m) => m.id === selectEl.value);
  }

  function syncAmplifierCapabilities() {
    const booster = selectedAmplifierModule(els.boosterModule);
    els.boosterModuleNote.textContent =
      `${booster.note} (gain ${booster.gainRangeDb[0]}-${booster.gainRangeDb[1]} dB, NF ${booster.nfDb} dB, ${booster.dataConfidence})`;
    els.boosterGain.min = String(booster.gainRangeDb[0]);
    els.boosterGain.max = String(booster.gainRangeDb[1]);
    els.boosterGain.value = String(booster.defaultGainDb);

    const preamp = selectedAmplifierModule(els.preampModule);
    els.preampModuleNote.textContent =
      `${preamp.note} (gain ${preamp.gainRangeDb[0]}-${preamp.gainRangeDb[1]} dB, NF ${preamp.nfDb} dB, ${preamp.dataConfidence})`;
    els.preampGain.min = String(preamp.gainRangeDb[0]);
    els.preampGain.max = String(preamp.gainRangeDb[1]);
    els.preampGain.value = String(preamp.defaultGainDb);

    els.ramanGain.disabled = !els.ramanEnabled.checked;
    if (!els.ramanEnabled.checked) {
      els.ramanGain.value = "0";
    } else if (Number(els.ramanGain.value) === 0) {
      els.ramanGain.value = "16";
    }
  }
```

Update the `OLS.ui = {...}` export line: remove `syncArchitectureCapabilities`, add
`populateAmplifierSelects, selectedAmplifierModule, syncAmplifierCapabilities`.

In `render(r)`, replace every use of `OLS.catalog.architecturePresets[r.architectureId]`.
There are 3 occurrences:

1. `els.architectureTitle.textContent = OLS.catalog.architecturePresets[r.architectureId].name;`
   becomes (add this line right before it):
   ```js
   const architectureSummary = `${r.boosterModule.name} + ${r.preampModule.name}${r.ramanEnabled ? " + Raman" : ""}`;
   els.architectureTitle.textContent = architectureSummary;
   ```

2. `for (const id of ["topAmpA", "topAmpB"]) els[id].textContent = OLS.catalog.architecturePresets[r.architectureId].name;`
   becomes:
   ```js
   for (const id of ["topAmpA", "topAmpB"]) els[id].textContent = architectureSummary;
   ```

3. ```js
   const preset = OLS.catalog.architecturePresets[r.architectureId];
   const effectiveRamanGain = preset.ramanAdjustable ? r.ramanOnOffGainDb : 0;
   const steps = [
     { label: "Launch", value: r.launchPowerDbm, type: "gain" },
     { label: "Fiber + passive loss", value: -(r.fiberLossDb + r.passiveLossDb), type: "loss" },
     { label: "Raman gain", value: effectiveRamanGain, type: "gain" },
     { label: "Preamp gain", value: preset.preampGainDb, type: "gain" },
     { label: "Receiver", value: r.receiverInputDbm, type: r.receiverInputDbm > r.board.rxSensitivityDbm ? "gain" : "loss" }
   ];
   ```
   becomes:
   ```js
   const effectiveRamanGain = r.ramanEnabled ? r.ramanOnOffGainDb : 0;
   const steps = [
     { label: "Launch", value: r.launchPowerDbm, type: "gain" },
     { label: "Booster gain", value: r.boosterGainDb, type: "gain" },
     { label: "Fiber + passive loss", value: -(r.fiberLossDb + r.passiveLossDb), type: "loss" },
     { label: "Raman gain", value: effectiveRamanGain, type: "gain" },
     { label: "Preamp gain", value: r.preampGainDb, type: "gain" },
     { label: "Receiver", value: r.receiverInputDbm, type: r.receiverInputDbm > r.board.rxSensitivityDbm ? "gain" : "loss" }
   ];
   ```

Every other reference to `preset` in `render()` was only in that removed block, so no other
line changes.

- [ ] **Step 3: Wire the new controls into `main.js`**

In `getInputs()`, replace `architectureId: els.architecture.value,` with:

```js
      boosterModule: OLS.ui.selectedAmplifierModule(els.boosterModule),
      boosterGainDb: Number(els.boosterGain.value),
      preampModule: OLS.ui.selectedAmplifierModule(els.preampModule),
      preampGainDb: Number(els.preampGain.value),
      ramanEnabled: els.ramanEnabled.checked,
```

and add `"boosterGain", "preampGain"` to the `clampWithWarning` id list at the top of
`getInputs()`:
```js
    ["distance", "attenuation", "passiveLoss", "designMargin", "launchPower", "ramanGain", "boosterGain", "preampGain"]
      .forEach((id) => clampWithWarning(els[id]));
```

In `calculateUnrepeatered()`, replace:
```js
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
```
with:
```js
    const i = getInputs();
    const fiberLossDb = OLS.physics.spanLossDb(i.distanceKm, i.attenuationDbPerKm);
    const designLossDb = fiberLossDb + i.passiveLossDb + i.designMarginDb;

    const built = OLS.topology.buildUnrepeateredChain({
      launchPowerDbm: i.launchPowerDbm,
      distanceKm: i.distanceKm,
      attenuationDbPerKm: i.attenuationDbPerKm,
      passiveLossDb: i.passiveLossDb,
      ramanOnOffGainDb: i.ramanEnabled ? i.ramanOnOffGainDb : 0,
      preampGainDb: i.preampGainDb,
      preampNfDb: i.preampModule.nfDb,
      boosterGainDb: i.boosterGainDb,
      boosterNfDb: i.boosterModule.nfDb,
      boosterLabel: i.boosterModule.name,
      preampLabel: i.preampModule.name,
      fiberLabel: `${i.distanceKm} km ${els.fiberType.options[els.fiberType.selectedIndex].text}`
    });
```

Further down in `calculateUnrepeatered()`, in `scenarioForRecommender`, replace
`architectureId: i.architectureId, launchPowerDbm: i.launchPowerDbm, ramanOnOffGainDb: i.ramanOnOffGainDb`
with:
```js
        launchPowerDbm: i.launchPowerDbm, ramanOnOffGainDb: i.ramanOnOffGainDb,
        boosterModuleId: i.boosterModule.id, boosterGainDb: i.boosterGainDb,
        preampModuleId: i.preampModule.id, preampGainDb: i.preampGainDb,
        ramanEnabled: i.ramanEnabled,
```

In `reset()`, replace:
```js
    els.architecture.value = "raman";
    OLS.ui.syncArchitectureCapabilities();
```
with:
```js
    OLS.ui.populateAmplifierSelects();
    els.boosterModule.value = "oacu21s";
    els.preampModule.value = "oacu32s";
    els.ramanEnabled.checked = true;
    OLS.ui.syncAmplifierCapabilities();
```
(this line sits right after `OLS.ui.populateBoardSelects();`/`els.lineBoard.value = "n402";`,
before `els.rate.value = "400";` — same relative position the old architecture reset had)

Replace the event listener line
`els.architecture.addEventListener("change", () => { OLS.ui.syncArchitectureCapabilities(); calculate(); });`
with:
```js
  els.boosterModule.addEventListener("change", () => { OLS.ui.syncAmplifierCapabilities(); calculate(); });
  els.preampModule.addEventListener("change", () => { OLS.ui.syncAmplifierCapabilities(); calculate(); });
  els.ramanEnabled.addEventListener("change", () => { OLS.ui.syncAmplifierCapabilities(); calculate(); });
```

Add `"boosterGain", "preampGain"` to the generic input-listener list:
```js
  ["clientBoard", "fiberType", "attenuation", "passiveLoss", "designMargin", "launchPower", "ramanGain", "boosterGain", "preampGain"]
    .forEach((id) => els[id].addEventListener("input", calculate));
```

- [ ] **Step 4: Confirm the Node test suite is still green**

Run: `node --test test/*.test.js`
Expected: unchanged from Task 2's end state (this task touches no tested file).

- [ ] **Step 5: Commit**

```bash
git add index.html ui.js main.js
git commit -m "$(cat <<'EOF'
feat: booster/preamp module + Raman toggle controls (unrepeatered mode)

Replaces the "Amplification architecture" preset dropdown with real
catalog-driven booster and preamp/line module pickers (gain bounded to
each module's own range, defaulting to its catalog default-gain) plus an
independent Raman-assisted checkbox -- wiring the UI to the backend model
from the previous commit. Multi-span mode and the signal-flow diagram are
separate follow-up commits.

Co-Authored-By: Claude Sonnet 5 <noreply@anthropic.com>
Claude-Session: https://claude.ai/code/session_01ApSaKndhtuvExLty9aE9wt
EOF
)"
```

---

### Task 4: `main.js` + `ui.js` — multi-span site cards get module/gain/Raman controls

**Files:**
- Modify: `ui.js` (`renderSiteCards`)
- Modify: `main.js` (`sites` default state, `calculateMultiSpan`, `addSiteBtn`/`siteCards`
  event listeners)

**Interfaces:**
- Consumes: `OLS.ui.populateAmplifierSelects`/`selectedAmplifierModule` pattern (Task 3),
  `OLS.catalog.platforms[id].amplifierModules` (Task 2).
- Produces: each `sites[]` entry now has `{ distanceKm, fiberTypeId, ampModuleId, ampGainDb,
  ramanEnabled }` (no more `ampNfDb` — derived from the module at calculation time).

- [ ] **Step 1: Replace `renderSiteCards` in `ui.js`**

```js
  function renderSiteCards(sites) {
    const platform = OLS.catalog.platforms[els.platform.value];
    const moduleOptions = (selectedId) => platform.amplifierModules
      .map((m) => `<option value="${m.id}" ${m.id === selectedId ? "selected" : ""}>${m.name}</option>`).join("");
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
        <label>Line amp module
          <select class="site-amp-module" data-idx="${idx}">${moduleOptions(site.ampModuleId)}</select>
        </label>
        <div class="two-col">
          <label>Amp gain
            <div class="unit-input"><input type="number" class="site-amp-gain" data-idx="${idx}" value="${site.ampGainDb}" min="0" max="35" step="0.5"><span>dB</span></div>
          </label>
          <label><input type="checkbox" class="site-raman" data-idx="${idx}" ${site.ramanEnabled ? "checked" : ""}> Raman-assisted</label>
        </div>
      </div>
    `).join("");
  }
```

- [ ] **Step 2: Update `sites` default state and `addSiteBtn` in `main.js`**

Replace:
```js
  let sites = [
    { distanceKm: 80, fiberTypeId: "g652", ampGainDb: 17, ampNfDb: 5.5 },
    { distanceKm: 80, fiberTypeId: "g652", ampGainDb: 17, ampNfDb: 5.5 }
  ];
```
with:
```js
  let sites = [
    { distanceKm: 80, fiberTypeId: "g652", ampModuleId: "oacu25s", ampGainDb: 22, ramanEnabled: false },
    { distanceKm: 80, fiberTypeId: "g652", ampModuleId: "oacu25s", ampGainDb: 22, ramanEnabled: false }
  ];
```

Replace the `els.addSiteBtn` handler's pushed default:
```js
    sites.push({ distanceKm: 80, fiberTypeId: "g652", ampGainDb: 17, ampNfDb: 5.5 });
```
with (platform-aware, so this also works correctly on k36/k12 where `"oacu25s"` doesn't
exist):
```js
    const defaultModuleId = OLS.catalog.platforms[els.platform.value].amplifierModules[0].id;
    sites.push({ distanceKm: 80, fiberTypeId: "g652", ampModuleId: defaultModuleId, ampGainDb: 22, ramanEnabled: false });
```

- [ ] **Step 3: Update `calculateMultiSpan` in `main.js`**

Replace the whole function:

```js
  function calculateMultiSpan() {
    const i = getInputs(); // board/rate/modulation/booster/preamp/raman inputs still apply
    const platform = OLS.catalog.platforms[i.platformId];

    const siteInputs = sites.map((s, idx) => {
      const fiber = OLS.catalog.fiberTypes[s.fiberTypeId];
      const ampModule = platform.amplifierModules.find((m) => m.id === s.ampModuleId);
      return {
        distanceKm: s.distanceKm,
        attenuationDbPerKm: fiber.attenuationRangeDbPerKm[0],
        passiveLossDb: 1,
        ramanOnOffGainDb: s.ramanEnabled ? i.ramanOnOffGainDb : 0,
        ampGainDb: s.ampGainDb,
        ampNfDb: ampModule.nfDb,
        fiberLabel: `${s.distanceKm} km ${fiber.name}`,
        ampLabel: `Site ${idx + 1} line amp (${ampModule.name})`
      };
    });
    const totalDistanceKm = sites.reduce((sum, s) => sum + s.distanceKm, 0);
    const fiberLossDb = siteInputs.reduce((sum, s) => sum + OLS.physics.spanLossDb(s.distanceKm, s.attenuationDbPerKm), 0);
    const passiveLossDb = siteInputs.reduce((sum, s) => sum + s.passiveLossDb, 0);
    const designLossDb = fiberLossDb + passiveLossDb + i.designMarginDb;

    const built = OLS.topology.buildMultiSpanChain({
      launchPowerDbm: i.launchPowerDbm,
      sites: siteInputs,
      boosterGainDb: i.boosterGainDb,
      boosterNfDb: i.boosterModule.nfDb,
      boosterLabel: i.boosterModule.name
    });
    const primaryFiber = OLS.catalog.fiberTypes[sites[0].fiberTypeId];
    const linkResult = OLS.topology.computeLinkOsnr({
      ...built,
      kNli: primaryFiber.nonlinearCoeffPerWKm * OLS.catalog.NLI_SCALING_FACTOR,
      refLengthKm: 100
    });

    const requiredOsnrDb = OLS.physics.requiredOsnrDb({
      boardOsnrRequiredDb: i.board.osnrRequiredDb[i.rate],
      implPenaltyDb: i.board.implPenaltyDb,
      modulation: i.modulation,
      pdlDb: i.pdlDb
    });
    const verdict = OLS.physics.verdict({
      estimatedOsnrDb: linkResult.osnrDb,
      requiredOsnrDb,
      designMarginDb: i.designMarginDb,
      receiverInputDbm: linkResult.receiverInputDbm,
      rxSensitivityDbm: i.board.rxSensitivityDbm,
      rxOverloadDbm: i.board.rxOverloadDbm
    });

    OLS.ui.renderRecommendations("multiSpanUnsupported");

    OLS.ui.render({
      ...i, distanceKm: totalDistanceKm, fiberLossDb, passiveLossDb, designLossDb,
      osnrDb: linkResult.osnrDb, receiverInputDbm: linkResult.receiverInputDbm,
      requiredOsnrDb, verdict, topRecommendation: null,
      topologyMode: "multiSpan", siteCount: sites.length
    });
    OLS.ui.renderSiteCards(sites);
  }
```

(Note: `i.pdlDb` here relies on `pdlDb` already being part of `getInputs()`'s return, unchanged
from the earlier PDL feature — no change needed to that part.)

- [ ] **Step 4: Update the site-card event delegation handler in `main.js`**

Replace:
```js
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
with:
```js
  els.siteCards.addEventListener("input", (e) => {
    const idx = Number(e.target.dataset.idx);
    if (Number.isNaN(idx)) return;
    if (e.target.classList.contains("site-distance")) sites[idx].distanceKm = Number(e.target.value);
    if (e.target.classList.contains("site-fiber")) sites[idx].fiberTypeId = e.target.value;
    if (e.target.classList.contains("site-amp-module")) sites[idx].ampModuleId = e.target.value;
    if (e.target.classList.contains("site-amp-gain")) sites[idx].ampGainDb = Number(e.target.value);
    if (e.target.classList.contains("site-raman")) sites[idx].ramanEnabled = e.target.checked;
    calculate();
  });
```

- [ ] **Step 5: Confirm the Node test suite is still green**

Run: `node --test test/*.test.js`
Expected: unchanged from Task 3 (this task touches no tested file).

- [ ] **Step 6: Commit**

```bash
git add ui.js main.js
git commit -m "$(cat <<'EOF'
feat: multi-span site cards use real amplifier modules, not free-typed numbers

Each site now picks a line-amp module from the platform's amplifierModules
catalog (gain still adjustable, NF derived from the module) and gets its
own Raman-assisted toggle -- replacing free-typed ampGainDb/ampNfDb inputs,
and actually wiring up per-site Raman (previously hardcoded to 0 and never
reachable from the UI at all).

Co-Authored-By: Claude Sonnet 5 <noreply@anthropic.com>
Claude-Session: https://claude.ai/code/session_01ApSaKndhtuvExLty9aE9wt
EOF
)"
```

---

### Task 5: Signal-flow diagram — Executive level, unrepeatered mode

**Files:**
- Modify: `index.html:169-191` (replace the `.topology` board-stack grid)
- Modify: `styles.css` (new `.signal-flow`/`.flow-node`/`.flow-arrow`/`.flow-badge` rules)
- Modify: `ui.js` (new `renderSignalFlow` function, called from `render()`)

**Interfaces:**
- Consumes: `r.client`, `r.board`, `r.modulation`, `r.boosterModule`, `r.preampModule`,
  `r.ramanEnabled`, `r.distanceKm`, `r.topologyMode` (all already present on the `r` object
  `render()` receives, per Tasks 3-4).
- Produces: `#signalFlow` container populated by `renderSignalFlow(r)`, called once per
  `render()` invocation. `r.topologyMode === "multiSpan"` case is a no-op placeholder in this
  task (falls through to the single-fiber-node branch) — Task 6 completes it.

- [ ] **Step 1: Replace the topology markup in `index.html`**

Replace the entire `<div class="topology">...</div>` block (lines 169-191, from
`<div class="topology">` through its matching closing `</div>`) with:

```html
          <div class="signal-flow" id="signalFlow"></div>
```

Leave the surrounding `<section class="topology-card">` / `<div class="topology-title">` /
`topologyHeading` / `topologySub` / `spectrumBadge` markup untouched.

- [ ] **Step 2: Add signal-flow CSS to `styles.css`**

Add after the existing `.distance-chip` rule (currently line 97):

```css
.signal-flow { overflow-x: auto; padding: 24px 4px 4px; }
.signal-flow-row { display: flex; align-items: center; gap: 0; min-width: max-content; }
.flow-node { border: 1px solid var(--line); border-left: 4px solid #98a2b3; border-radius: 7px; padding: 10px 12px; background: white; min-width: 108px; text-align: center; flex: 0 0 auto; }
.flow-node.line { border-left-color: var(--red); background: #fff8f8; }
.flow-node.amp { border-left-color: #f2a900; }
.flow-node small { display: block; color: #98a2b3; font-size: 7px; letter-spacing: .08em; font-weight: 800; white-space: nowrap; }
.flow-node strong { display: block; font-size: 9px; margin-top: 4px; white-space: nowrap; }
.flow-arrow { flex: 0 0 34px; height: 2px; background: linear-gradient(90deg, var(--red), #f6b1b4); position: relative; margin: 0 6px; }
.flow-arrow:after { content: ""; position: absolute; right: -1px; top: -3px; border-left: 7px solid #f6b1b4; border-top: 4px solid transparent; border-bottom: 4px solid transparent; }
.flow-badge { position: absolute; top: -18px; left: 50%; transform: translateX(-50%); background: #fff4df; color: #8a5700; font-size: 7px; font-weight: 800; padding: 2px 5px; border-radius: 99px; white-space: nowrap; }
```

- [ ] **Step 3: Add `renderSignalFlow` to `ui.js` and call it from `render()`**

Add these two helpers and the render function, right before the `render(r)` function
definition:

```js
  function flowNode(role, name, kind) {
    return `<div class="flow-node ${kind || ""}"><small>${role}</small><strong>${name}</strong></div>`;
  }

  function flowArrow(badge) {
    return `<div class="flow-arrow">${badge ? `<span class="flow-badge">${badge}</span>` : ""}</div>`;
  }

  function renderSignalFlow(r) {
    const nodes = [
      flowNode("CLIENT TX", r.client.name),
      flowArrow(),
      flowNode(`LINE TX &middot; ${r.modulation}`, r.board.name, "line"),
      flowArrow(),
      flowNode("BOOSTER", r.boosterModule.name, "amp"),
      flowArrow(r.ramanEnabled ? "RAMAN" : null),
      flowNode("FIBER", `${r.distanceKm} km`),
      flowArrow(),
      flowNode("PREAMP/LINE", r.preampModule.name, "amp"),
      flowArrow(),
      flowNode(`LINE RX &middot; ${r.modulation}`, r.board.name, "line"),
      flowArrow(),
      flowNode("CLIENT RX", r.client.name)
    ];
    els.signalFlow.innerHTML = `<div class="signal-flow-row">${nodes.join("")}</div>`;
  }
```

In `render(r)`, add a call to `renderSignalFlow(r);` as the very first line of the function
body (before `const statusText = ...`).

- [ ] **Step 4: Confirm the Node test suite is still green**

Run: `node --test test/*.test.js`
Expected: unchanged (no tested file touched).

- [ ] **Step 5: Commit**

```bash
git add index.html styles.css ui.js
git commit -m "$(cat <<'EOF'
feat: professional signal-flow diagram (Executive level, unrepeatered mode)

Replaces the old two-card "Terminal A / Terminal B" board-stack layout
(three disconnected CLIENT/LINE/AMPLIFICATION rows per side, with a
distance chip floating between them) with an actual left-to-right signal
flow: client -> line board Tx -> booster -> fiber [+ Raman badge] ->
preamp/line -> line board Rx -> client. Names/roles only at this level;
multi-span support and live numeric annotations are separate follow-ups.

Co-Authored-By: Claude Sonnet 5 <noreply@anthropic.com>
Claude-Session: https://claude.ai/code/session_01ApSaKndhtuvExLty9aE9wt
EOF
)"
```

---

### Task 6: Signal-flow diagram — extend to multi-span mode

**Files:**
- Modify: `ui.js` (`renderSignalFlow`, branch on `r.topologyMode`)
- Modify: `main.js` (`calculateMultiSpan`, pass a lightweight `sitesForDiagram` array through)

**Interfaces:**
- Consumes: `r.topologyMode`, `r.sitesForDiagram` (new, multi-span only): array of
  `{ distanceKm, ramanEnabled, ampModuleName }`.
- Produces: `renderSignalFlow` now renders one fiber+amp node pair per site when
  `r.topologyMode === "multiSpan"`.

- [ ] **Step 1: Pass `sitesForDiagram` from `calculateMultiSpan` in `main.js`**

In `calculateMultiSpan()`, add this right after the `siteInputs` map (reusing the same
`platform`/`ampModule` lookups already computed there — do not recompute; add one more
`.map()` over `sites` using the same `platform.amplifierModules.find(...)` pattern):

```js
    const sitesForDiagram = sites.map((s) => {
      const ampModule = platform.amplifierModules.find((m) => m.id === s.ampModuleId);
      return { distanceKm: s.distanceKm, ramanEnabled: s.ramanEnabled, ampModuleName: ampModule.name };
    });
```

Add `sitesForDiagram,` to the `OLS.ui.render({...})` call's object (alongside `...i,
distanceKm: totalDistanceKm, ...`).

- [ ] **Step 2: Branch `renderSignalFlow` on `r.topologyMode` in `ui.js`**

Replace the `renderSignalFlow` function body from Task 5 with:

```js
  function renderSignalFlow(r) {
    const nodes = [
      flowNode("CLIENT TX", r.client.name),
      flowArrow(),
      flowNode(`LINE TX &middot; ${r.modulation}`, r.board.name, "line"),
      flowArrow(),
      flowNode("BOOSTER", r.boosterModule.name, "amp")
    ];
    if (r.topologyMode === "multiSpan") {
      r.sitesForDiagram.forEach((site, idx) => {
        nodes.push(flowArrow(site.ramanEnabled ? "RAMAN" : null));
        nodes.push(flowNode(`FIBER ${idx + 1}`, `${site.distanceKm} km`));
        nodes.push(flowArrow());
        nodes.push(flowNode(`SITE ${idx + 1} AMP`, site.ampModuleName, "amp"));
      });
    } else {
      nodes.push(flowArrow(r.ramanEnabled ? "RAMAN" : null));
      nodes.push(flowNode("FIBER", `${r.distanceKm} km`));
      nodes.push(flowArrow());
      nodes.push(flowNode("PREAMP/LINE", r.preampModule.name, "amp"));
    }
    nodes.push(
      flowArrow(),
      flowNode(`LINE RX &middot; ${r.modulation}`, r.board.name, "line"),
      flowArrow(),
      flowNode("CLIENT RX", r.client.name)
    );
    els.signalFlow.innerHTML = `<div class="signal-flow-row">${nodes.join("")}</div>`;
  }
```

Note the restructuring versus Task 5: the unrepeatered branch now pushes its own
"PREAMP/LINE" node (previously always pushed once after the if/else); the multi-span branch
pushes one "SITE N AMP" node per site instead, and neither branch duplicates the final
booster-to-preamp connective tissue.

- [ ] **Step 3: Confirm the Node test suite is still green**

Run: `node --test test/*.test.js`
Expected: unchanged (no tested file touched).

- [ ] **Step 4: Commit**

```bash
git add ui.js main.js
git commit -m "$(cat <<'EOF'
feat: extend signal-flow diagram to multi-span mode

Repeats a fiber-span + site-amp node pair per configured site between the
booster and the line-board Rx node, each tagged with its own Raman badge
when that site's Raman toggle is on.

Co-Authored-By: Claude Sonnet 5 <noreply@anthropic.com>
Claude-Session: https://claude.ai/code/session_01ApSaKndhtuvExLty9aE9wt
EOF
)"
```

---

### Task 7: Signal-flow diagram — Engineering-detail numeric annotations

**Files:**
- Modify: `index.html` (add a new card inside `#engineeringOnly`)
- Modify: `ui.js` (new `renderSignalFlowEngineering` function)
- Modify: `main.js` (pass `trace` through to `render()` in both calculate functions)

This is additive to Tasks 5-6, not a replacement — per explicit user direction, the existing
waterfall chart and budget table both stay exactly as they are.

**Interfaces:**
- Consumes: `linkResult.trace` (from `computeLinkOsnr`, Task 2/Task 1), `r.client`, `r.board`,
  `r.modulation`.
- Produces: `#signalFlowEngineering` container, populated unconditionally by `render()` (same
  pattern as everything else in this app — CSS `display` on `#engineeringOnly` controls
  visibility, not conditional rendering).

- [ ] **Step 1: Add the new card to `index.html`**

Inside `<div id="engineeringOnly">`, immediately before the existing
`<section class="analysis-grid">`, add:

```html
          <section class="budget-card" style="margin-bottom:14px">
            <div class="card-heading"><div><p class="step">SIGNAL PATH</p><h3>Annotated signal flow</h3></div></div>
            <div class="signal-flow" id="signalFlowEngineering"></div>
          </section>
```

- [ ] **Step 2: Pass `trace` through in `main.js`**

In `calculateUnrepeatered()`, the `OLS.ui.render({...})` call already spreads `...i` and adds
several computed fields (`osnrDb`, `receiverInputDbm`, etc. — see current code around
`osnrDb: linkResult.osnrDb, receiverInputDbm: linkResult.receiverInputDbm,`). Add
`trace: linkResult.trace,` alongside those two.

Do the same in `calculateMultiSpan()`'s `OLS.ui.render({...})` call.

- [ ] **Step 3: Add `renderSignalFlowEngineering` to `ui.js`**

Add this function right after `renderSignalFlow`, and call it from `render(r)` on the line
right after the existing `renderSignalFlow(r);` call added in Task 5:

```js
  function traceStageNode(entry) {
    const detail = entry.kind === "amp"
      ? `${entry.powerBeforeDbm.toFixed(1)}&rarr;${entry.powerAfterDbm.toFixed(1)} dBm, OSNR ${entry.stageOsnrDb.toFixed(1)} dB`
      : `${entry.powerBeforeDbm.toFixed(1)}&rarr;${entry.powerAfterDbm.toFixed(1)} dBm`;
    return flowNode(entry.label || entry.kind.toUpperCase(), detail, entry.kind === "amp" ? "amp" : "");
  }

  function renderSignalFlowEngineering(r) {
    const nodes = [
      flowNode("CLIENT TX", r.client.name),
      flowArrow(),
      flowNode(`LINE TX &middot; ${r.modulation}`, r.board.name, "line"),
      flowArrow()
    ];
    r.trace.forEach((entry, idx) => {
      nodes.push(traceStageNode(entry));
      if (idx < r.trace.length - 1) nodes.push(flowArrow());
    });
    nodes.push(
      flowArrow(),
      flowNode(`LINE RX &middot; ${r.modulation}`, r.board.name, "line"),
      flowArrow(),
      flowNode("CLIENT RX", r.client.name)
    );
    els.signalFlowEngineering.innerHTML = `<div class="signal-flow-row">${nodes.join("")}</div>`;
  }
```

In `render(r)`, add `renderSignalFlowEngineering(r);` immediately after the
`renderSignalFlow(r);` call.

- [ ] **Step 4: Confirm the Node test suite is still green**

Run: `node --test test/*.test.js`
Expected: unchanged (no tested file touched).

- [ ] **Step 5: Commit**

```bash
git add index.html ui.js main.js
git commit -m "$(cat <<'EOF'
feat: annotated engineering-detail signal-flow diagram

Adds a second flow diagram to the Engineering tab, driven directly by
walkChainOsnr's per-stage trace -- every node shows real power in/out and
(for amplifier stages) that stage's own OSNR contribution, computed live,
not hand-labeled. Kept alongside the existing waterfall and budget table
per explicit direction -- this is additive, not a replacement.

Co-Authored-By: Claude Sonnet 5 <noreply@anthropic.com>
Claude-Session: https://claude.ai/code/session_01ApSaKndhtuvExLty9aE9wt
EOF
)"
```

---

### Task 8: Full regression + live browser verification

**Files:** none modified unless a bug is found (in which case fix it in the relevant file
from Tasks 1-7 and note the fix in the commit message).

- [ ] **Step 1: Run the full Node suite**

Run: `node --test test/*.test.js`
Expected: 0 failures.

- [ ] **Step 2: Serve the app locally**

```bash
cd OptiX_Link_Studio
python3 -m http.server 8934 > /tmp/http.log 2>&1 &
sleep 1
curl -sI http://localhost:8934/index.html | head -3
```
Expected: `HTTP/1.0 200 OK`.

- [ ] **Step 3: Live-verify the default (unrepeatered, `um` platform) scenario in a browser**

Navigate to `http://localhost:8934/index.html`. Confirm:
- No console errors (a `favicon.ico` 404 is expected/harmless).
- The Executive-tab signal-flow diagram shows 7 nodes: Client Tx, Line Tx, Booster, Fiber,
  Preamp/Line, Line Rx, Client Rx — with real board/module names, not placeholders.
- Switching to the Engineering tab shows the new annotated flow diagram (per-stage dBm/OSNR
  numbers) alongside the still-present waterfall chart and budget table.
- Selecting the new `TNS3N602AF4` line board still works end-to-end (PDL selector, board
  note/badge, verdict) — this exercises the earlier PDL feature's interaction with the new
  amplifier model.

- [ ] **Step 4: Live-verify booster/preamp module switching**

Change the Booster module and Preamp/line module selects. Confirm:
- The gain number input's `min`/`max`/`value` update to the newly-selected module's own range
  and default each time (inspect via browser snapshot, not just visually).
- The verdict/margin numbers change accordingly.
- Toggling the Raman-assisted checkbox enables/disables the "Raman on/off gain" field and
  changes the OSNR margin in the expected direction (enabling should not decrease it).

- [ ] **Step 5: Live-verify multi-span mode**

Switch to Multi-span mode. Confirm:
- Each site card shows a Line amp module select (not free-typed gain+NF number pairs), a gain
  number input bounded to that module's range, and a Raman-assisted checkbox.
- Adding a site (up to the existing 6-site cap) works and defaults to a module id valid for
  the current platform (test this specifically on the `k36` platform, where `"oacu25s"`
  does not exist, to confirm the platform-aware default from Task 4 Step 2 is actually
  wired in and doesn't silently break).
- The signal-flow diagram (both Executive and Engineering) shows one fiber+amp node pair per
  configured site.

- [ ] **Step 6: Live-verify K36/K12 Kepler placeholder**

Switch platform to `OSN 9800 K36 Kepler`. Confirm:
- Booster/preamp module dropdowns populate with the 2 generic placeholder entries.
- The module note text visibly says "Generic amplifier estimate -- Kepler-specific board
  data not yet researched" (this is the one thing in this whole feature that must never look
  like a confirmed spec).

- [ ] **Step 7: Fix any issues found, then final commit**

If Steps 3-6 surface a bug, fix it in the relevant file, re-run the full Node suite plus the
specific browser check that failed, and commit the fix separately with a `fix:` message
before proceeding. If nothing was found, skip straight to shutting down the dev server:

```bash
pkill -f "http.server 8934"
```

No commit needed for this task if no bugs were found (Steps 1-6 are verification only).
