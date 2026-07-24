# Amplifier Catalog + Signal-Flow Diagram (Design)

Date: 2026-07-24
Status: Approved by user, pending implementation plan

## 1. Goals

Replace the generic 4-item `architecturePresets` abstraction (Raman/Hybrid/EDFA/ROPA) with a
real, platform-scoped optical-amplifier module catalog grounded in actual Huawei OSN 9800 M24
hardware (the TNG2 DAP/OACU pluggable-amplifier family), and add a professional signal-flow
diagram that renders the actual selected boards/modules/architecture as a left-to-right block
diagram — in both topology modes (unrepeatered and multi-span), at two detail levels
(Executive: names/roles only; Engineering: live per-stage numeric annotations).

This is a continuation of [[optix-link-studio-rebuild]]'s honesty-over-polish approach: every
new numeric field is tagged `dataConfidence`, and gaps in sourced data (missing NF figures,
missing Kepler board data) are disclosed as estimates or placeholders, never filled in with
invented vendor-grade precision.

## 2. Non-goals / scope limits

Carried forward from the parent design's trust boundary, plus new limits specific to this
feature:

- **Extended-C (TNG3 family) and C+L (WDAP/WDAPXF) amplifier baseboards are out of scope.**
  This app has no multi-band model; the source compatibility table marks these "Conditional"
  or a different band anyway.
- **Legacy C96 modules (TN52OACE1xx, TNG3OACE1xx) and TN97OAU2 are excluded.** The sourced
  guidance explicitly says not to auto-select these for a Super-C/TNS3N602AF4 design.
- **ROPA/HBA support is dropped, not replaced.** The old "HBA + Raman + ROPA" preset has no
  corresponding module in the new M24 source data. Rather than invent one, this capability is
  removed; it can return if/when real ROPA module data is found.
- **K36/K12 Kepler amplifier modules are a labeled generic placeholder, not real board data.**
  The sourced data is specific to M24; Kepler is a distinct chassis line and pluggable amp
  modules are typically form-factor-specific, so nothing from the M24 catalog is reused there.
  The placeholder carries forward today's existing Raman/Hybrid/EDFA numbers under a note:
  "Generic amplifier estimate — Kepler-specific board data not yet researched."
- **NF (noise figure) per amplifier module is this project's own engineering estimate**, not
  from the sourced data — the source gave only adjustable gain ranges, explicitly noting NF
  matters but not listing it. Tagged `dataConfidence: "estimated"`, distinct from the
  gain-range figures which did come from the source.

## 3. Data model changes (`data/catalog.js`)

`architecturePresets` is removed entirely. Each platform gains an `amplifierModules` array,
the same shape as `lines`/`clients` today:

```js
amplifierModule: {
  id, name,                       // e.g. "TNG2OACU25S"
  gainRangeDb: [min, max],        // adjustable range, from sourced data where available
  defaultGainDb,                  // sensible default within the range
  nfDb,                           // engineering estimate (see §2)
  dataConfidence: "estimated",
  note
}
```

### 3.1 `um` platform (M24) — in-scope Super-C modules

| id | gainRangeDb | defaultGainDb | nfDb (estimated) | note |
|---|---:|---:|---:|---|
| TNG2OACU14S | [8, 14] | 11 | 6.5 | Compact low-gain module; booster or intermediate use |
| TNG2OACU21S | [16, 21] | 18 | 6.0 | Booster or moderate-span line amplifier |
| TNG2OACU25S | [19, 25] | 22 | 5.0 | Standard OAU/line amplifier |
| TNG2OACU32S | [23, 32] | 27 | 4.5 | High-gain OAU/preamp |
| TNG2OACU25H | [18, 25] | 21 | 5.3 | Higher-output variant of OACU25S (~0.3 dB NF trade-off, estimated) |
| TNG2OACU32H | [23, 32] | 27 | 4.8 | Higher-output variant of OACU32S (estimated) |

Same flat list is used for **both** the booster-position and preamp/line-position selectors —
the sourced guidance shows the same physical module serves either role depending on
deployment position, not a fixed role per module.

Raman assistance (SRAPXF baseboard) becomes an **independent toggle**, additive to whichever
module is selected at the preamp/line position — not a separate preset — matching the sourced
description ("backward Raman *plus* pluggable EDFA").

### 3.2 `k36` / `k12` platforms — generic placeholder

Two entries carried forward from the old presets' numbers, explicitly labeled:

| id | gainRangeDb | defaultGainDb | nfDb | note |
|---|---:|---:|---:|---|
| generic-edfa | [15, 24] | 20 | 5.5 | Generic amplifier estimate — Kepler-specific board data not yet researched |
| generic-highgain | [20, 30] | 25 | 4.8 | Generic amplifier estimate — Kepler-specific board data not yet researched |

## 4. Physics/topology changes

### 4.1 Booster stage (new)

Today, `launchPowerDbm` is fed directly into the chain as the starting power, with no stage
modeling how it got there. To add a real booster stage without changing any existing
downstream number: the chain now starts at `launchPowerDbm - boosterGainDb`, passes through
`{kind: "amp", gainDb: boosterGainDb, noiseFigureDb: boosterNfDb}` (which brings power back up
to exactly `launchPowerDbm`), then continues into the existing span/Raman/preamp stages
unchanged. `launchPowerDbm` keeps its current user-facing meaning (power hitting the fiber);
only one new (typically small) noise term is added to the OSNR reciprocal-sum. Receiver power
and every existing downstream calculation are unaffected in isolation from that new term.

### 4.2 Raman as an independent toggle

`ramanOnOffGainDb > 0` already triggers `physics.buildRamanSpanStages(...)` in both chain
builders. This behavior is kept as-is; what changes is *where the gain value and the
toggle-enabled state come from* — a UI-level Raman checkbox + slider, not
`architecturePresets[id].ramanAdjustable`/`defaultRamanOnOffGainDb`. No physics.js change
needed here.

### 4.3 Multi-span sites

Each site's free-typed `ampGainDb`/`ampNfDb` (today) becomes: a line-amp module selection
(from the platform's `amplifierModules`) + a gain slider bounded to that module's range, plus
an independent per-site Raman toggle (today's multi-span mode hardcodes
`ramanOnOffGainDb: 0` in `main.js`'s `calculateMultiSpan` — this was never actually wired up;
the toggle now genuinely activates it). The booster stage applies once, at the very start of
the whole chain, shared between both topology modes.

### 4.4 Per-stage trace (new, additive)

`physics.walkChainOsnr()` currently returns only `{finalPowerDbm, stageOsnrValues, osnrDb}` —
no per-stage detail. Add an additive `trace` array to its return value: one entry per chain
stage, with power before/after and (for amp stages) that stage's own OSNR contribution. This
is purely additive — no existing field changes shape, no existing caller or test is affected.

`topology.js`'s chain builders also attach a human-readable `label` to each stage they build
(e.g. `"Booster (TNG2OACU21S)"`, `"Fiber span 2 (80 km G.652.D)"`,
`"Site 2 line amp (TNG2OACU25S)"`) so the UI can render real names without re-deriving
semantics from raw numbers. This is cosmetic/labeling only — no effect on any calculation.

## 5. UI design

### 5.1 Controls (replacing "Amplification architecture")

- **Booster module** select (options: platform's `amplifierModules`) + gain slider (bounded to
  the selected module's `gainRangeDb`, defaulting to `defaultGainDb`).
- **Preamp/line module** select (same catalog) + gain slider, same bounding behavior.
- **Raman-assisted** checkbox + on/off-gain slider, enabled only when checked.
- Multi-span: each site card gets its own line-amp module select + gain slider + Raman
  checkbox/slider, replacing today's free-typed amp gain/NF number inputs. The booster
  controls are shared (apply once, not per-site).

### 5.2 Signal-flow diagram (new)

One shared horizontal flow layout, used on both tabs at different detail levels:

```
Client Tx -> Line board Tx -> Booster -> Fiber span(s) [+ Raman badge] -> Preamp/line amp(s) -> Line board Rx -> Client Rx
```

Multi-span repeats the fiber+amp node pair per site, between the booster and the final preamp.

- **Executive tab:** each node shows board/module name and role only (e.g.
  "Booster — TNG2OACU21S"). No numbers.
- **Engineering tab:** same layout, every node/edge additionally shows live power (dBm),
  gain/loss (dB), and stage OSNR (for amp stages), sourced from the new `trace` array.

**Kept, not replaced:** the existing waterfall bar chart and the existing budget-row summary
table both stay on the Engineering tab exactly as they are today, alongside the new diagram —
per explicit user direction, this is an addition, not a replacement.

The diagram replaces today's simple stacked Terminal A/B cards (which showed CLIENT/LINE/
AMPLIFICATION as three disconnected rows per terminal with a distance chip between them) with
an actual connected flow, at both detail levels.

## 6. Testing & migration

- `physics.js`: TDD tests for the new `trace` field (per-stage before/after power, stage OSNR
  where applicable), confirming it's additive and all existing tests are untouched.
- `topology.js`: tests for the booster stage's backed-out-power math (receiver power
  unaffected by the new stage in isolation; the new stage OSNR term appears in the combine),
  and for per-stage `label` strings on both chain builders.
- `data/catalog.js`: extend `test/catalog.test.js` with an `amplifierModules` contract —
  ascending/valid `gainRangeDb`, `defaultGainDb` inside that range, positive `nfDb` — and a
  check that `um` has the 6 real modules while `k36`/`k12` have the labeled placeholder pair.
- `recommender.js`: new candidate axes (switch booster module, switch preamp module, toggle
  Raman) get the same "recalculate and only keep PASS" treatment as existing axes, tested the
  same way as today's `findImprovements` tests.
- UI (`ui.js`/`main.js`/`index.html`): no automated test harness exists for these today
  (consistent with the rest of the app) — verified live via browser, same as the PDL feature.
- **Migration:** `architecturePresets` and its consumers (`els.architecture`,
  `syncArchitectureCapabilities`) are removed outright. No deprecation shim — this app has no
  external users or versioning constraint to preserve compatibility for.
