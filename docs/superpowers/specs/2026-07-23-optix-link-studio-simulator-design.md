# OptiX Link Studio — Trusted Planning Simulator (Design)

Date: 2026-07-23
Status: Approved by user, pending implementation plan

## 1. Goals

Turn the existing "screening model" demo (`index.html` / `app.js` / `styles.css`) into a
defensible engineering planning simulator for Huawei OSN 9800 coherent links, usable both
as a top-level (executive/pre-sales) feasibility check and a low-level (engineering) budget
tool. The rebuild must:

- Fix the two structural bugs found in review: Raman gain not gated by architecture, and
  status/score contradiction (`app.js:93`, `app.js:143` in the current code).
- Replace fudge-constant physics with documented, cited formulas.
- Expand the board/module catalog to a broad OSN 9800 family.
- Support both unrepeatered and multi-span (inline OLA site) topologies.
- Give a strict binary PASS/FAIL verdict, not today's three-state pass/conditional/fail.
- Recommend concrete, re-verified fixes when a scenario fails, not canned advice text.
- Be honest about what is a real vendor spec vs. a modeled estimate, and honest about the
  physics model being a planning-grade approximation, not a vendor-validated simulation.

## 2. Non-goals / trust boundary

This tool will never be a substitute for Huawei's NCE / delivery design tools. It cannot
verify: measured OTDR traces, actual pump safety limits, per-unit factory calibration,
polarization effects, real full-fill channel loading, or vendor firmware behavior. The
existing "Procurement gate" disclaimer stays, reworded to match the richer model. This
boundary is a feature, not a gap to be silently closed — it's what keeps the tool honest.

## 3. Architecture

Stay a dependency-free static app (no build step, no framework) — this is what lets it be
opened as a plain file or dropped on any static host. `app.js` (214 lines today) will grow
well past 1000 lines across the new scope, so split into plain `<script>` files loaded in
sequence (NOT ES modules — modules hit CORS errors under `file://`, which would break the
"just open index.html" experience):

```
index.html
styles.css
data/catalog.js       -- boards, amp modules, fiber physical params (const data, no logic)
physics.js            -- OSNR cascade, nonlinear term, budget math (pure functions)
topology.js           -- span/site chain state: unrepeatered vs multi-span
recommender.js        -- search-based suggestion engine (depends on physics + catalog)
ui.js                 -- rendering / DOM binding (depends on all of the above)
main.js               -- event wiring, init
test-physics.html     -- standalone sanity harness (see §10)
```

All files attach to one global namespace object, `window.OLS`, e.g. `OLS.catalog`,
`OLS.physics.calculate(...)`, to avoid polluting globals while staying script-tag-simple.

## 4. Data model

### 4.1 Schema

```js
// data/catalog.js shape (illustrative, not exhaustive)
platform: {
  id, name,
  lines: [{ id, name, rates: [...], formats: [...], osnrRequired: {rate: dB},
            implPenaltyDb, note, dataConfidence: "published" | "estimated" }],
  clients: [{ id, name, dataConfidence }]
}
ampModule: { id, name, family: "booster"|"raman"|"preamp"|"ropa",
             gainDb, noiseFigureDb, maxOutputDbm, dataConfidence }
fiberType: { id, name, attenuationRange: [min,max], dispersionPsNmKm,
             effectiveAreaUm2, nonlinearCoeffPerWKm, dataConfidence }
```

### 4.2 Breadth

- Platforms: U32/U64/M24 (unified "U/M" family, as today), K36 Kepler, **new** T64/T32
  long-haul family.
- Line boards / client boards: extend each platform's list with more real variants
  (programmable and fixed-rate N-series boards).
- Amplifier modules: represent real module families individually (OBU/OAU boosters,
  RAU Raman units, HBA hybrid boosters) instead of today's 4 flattened "architecture"
  presets — presets become convenience shortcuts that populate a stage chain, not the
  only way to configure amplification.
- Fiber types: keep G.652.D / G.655 / Ultra-low-loss, add the physical parameters needed
  by §6.3 (dispersion, effective area, nonlinear coefficient) from published ITU-T
  fiber-class typical values.

### 4.3 Data provenance (the trust mechanism)

Every catalog entry carries `dataConfidence: "published" | "estimated"`:
- `"published"`: matches a publicly available Huawei OSN 9800 datasheet/whitepaper range.
- `"estimated"`: a plausible, industry-typical value not confirmed against a vendor source.

**Implementation note carried into the plan:** populating the expanded catalog requires an
actual research pass (web search for publicly available Huawei OSN 9800 documentation)
before the catalog is written — entries must not be invented and silently marked
`"published"`. Where no public source is found, the entry is `"estimated"` and says so in
the UI badge. This is a required task in the implementation plan, not something to skip.

## 5. Topology

Mode toggle in the control panel: **Unrepeatered span** (default) vs. **Multi-span**.

- Unrepeatered: same physical scope as today (Terminal A ↔ Terminal B), but amplification
  is now a real stage chain (booster → distributed Raman → preamp) rather than one flat
  preset, matching §6.
- Multi-span: "Add inline site" button, cap 6 sites. Each site is a card with: incoming
  span distance, fiber type/attenuation override, and an amplifier module (gain + NF).
  Sites can be removed/reordered. Total link length is the sum of all span distances and
  is shown at the top. The engine walks the full chain end-to-end for both loss and OSNR.

## 6. Physics engine

All formulas below are standard, citable optical-link-engineering formulas (Ramaswami &
Sivarajan, *Optical Networks*; Desurvire, *Erbium-Doped Fiber Amplifiers*; Islam, *Raman
Amplifiers for Telecommunications*; Poggiolini et al., the GN-model literature) — not
invented constants. Each is documented in code comments with its source and assumptions,
and re-checked against hand-calculated reference scenarios in `test-physics.html` (§10)
before being trusted.

### 6.1 Loss budget
Unchanged in spirit from today: `operatingLoss = Σ(span fiber loss) + Σ(passive/splice loss)`,
`designLoss = operatingLoss + designMargin`. In multi-span mode this sums across all sites.

### 6.2 OSNR via cascaded noise figure (replaces the "architecture score" fudge)

Per-stage cascade using the Friis noise-figure formula (linear domain):

```
F_total = F1 + (F2-1)/G1 + (F3-1)/(G1*G2) + ...
```

where each stage (booster, Raman-assisted span, preamp, or per-site inline amp) contributes
its own gain `G_i` and noise figure `F_i`. Final OSNR (dB, 0.1 nm reference bandwidth):

```
OSNR_dB = P_launch(dBm) - TotalLoss(dB) - NF_total(dB) + 58 - 10*log10(1)
```

`58 dB` is the standard ASE reference constant (`-10*log10(h·ν·Δν_ref)` at 1550 nm, 0.1 nm /
12.5 GHz reference bandwidth) used throughout optical-networking texts — documented as such
in code, not a magic number.

**Distributed Raman:** modeled as an effective noise-figure reduction on the span it
protects: `NF_effective_dB = NF_passive_span_reference_dB - k_raman * ramanOnOffGainDb`,
floored at a documented minimum (e.g. -1 dB) so it can never imply unphysical noiseless
amplification. `k_raman` and the floor are cited modeling assumptions from Raman-amplifier
literature, explicitly labeled as a simplification in both code comments and the
Engineering-detail UI.

### 6.3 Nonlinear penalty (simplified GN-model-style term — explicit scope boundary)

The full closed-form GN-model requires channel bandwidth, channel spacing, and full-fill
channel count, none of which this tool currently models. Rather than implement a partial
version of that formula and risk presenting wrong precision as vendor-grade, this uses a
scoped-down term that preserves the physically important behaviors the current heuristic
gets wrong:

```
L_eff_km  = (1 - 10^(-α*L/10)) / (α * ln(10)/10)      // effective nonlinear length
NLI_dB_per_span ≈ k_NLI(fiberType) * P_launch_mW^3 * L_eff_km / L_ref_km
TotalNLI_dB = Σ over spans (incoherent power sum, not simple addition of dB)
```

`k_NLI` is derived per fiber type from its published nonlinear coefficient (γ) and
effective area. This is **explicitly labeled in the UI** ("planning-grade nonlinear
approximation — not a validated GN-model simulation") rather than presented as the full
model. It correctly captures: cubic launch-power scaling, per-fiber-type dependence, and
— the key gap in today's app — **incoherent accumulation across multiple spans**, so a
4×100 km multi-span link is correctly penalized more than a single 400 km span.

### 6.4 Required OSNR
Per-board, per-rate published/estimated OSNR requirement (from catalog) plus modulation
penalty (QPSK/8QAM/16QAM) plus board implementation penalty — same shape as today, sourced
from the expanded catalog instead of a single flat table.

## 7. Binary decision

```
osnrMargin  = estimatedOsnr - requiredOsnr - designMargin
lossMargin  = archMaxLoss   - designLoss                 (or, multi-span: per-site headroom)
PASS  iff  osnrMargin >= 0  AND  lossMargin >= 0
FAIL  otherwise
```

No third state. The UI shows which of the two is binding (kept from today's "Limited by
span-loss / Limited by OSNR" note, now authoritative rather than cosmetic, since it's
derived from the same two numbers driving the verdict).

## 8. Recommendation engine

Triggered when status is FAIL, or PASS with `min(osnrMargin, lossMargin) < 1 dB` ("thin
pass" — still worth showing options).

Search axes, each independently re-run through the full §6 physics model:
1. Line board swap (within current platform)
2. Architecture / amp-module swap
3. Modulation change
4. Fiber type change
5. Launch power steps (± within board/module safe range)
6. Splice/passive loss reduction steps (represents "re-splice the route")
7. Multi-span only: add one more inline site

A small set of high-value two-axis combinations (e.g., board + architecture together) are
also tried. Every candidate is a **real recalculation**, not a lookup table. Passing
candidates are ranked: fewest changed axes first, then by resulting minimum margin
(more headroom ranks higher). Top 3–4 are shown with the quantified delta, e.g.:

> "Switch line board to TNS2N504 + move to ROPA architecture → PASS, +2.1 dB margin"

If no candidate in the search space passes, the tool says so directly ("No single- or
dual-lever change in the modeled catalog closes this link — architecture-level redesign
needed") rather than fabricating a suggestion.

## 9. UI

Results panel gains an **Executive summary / Engineering detail** toggle (tabs):

- **Executive summary:** large binary PASS/FAIL badge, one–two sentence plain-language
  verdict, the single best recommended action (if not a clean pass) tagged with qualitative
  Effort/Risk (Low/Med/High — no invented cost figures), and a one-line data-confidence
  note ("Based on published + estimated OSN 9800 specs — vendor NCE validation required").
- **Engineering detail:** full waterfall + budget table (as today, extended), the per-stage
  NF cascade breakdown, the nonlinear term broken out per span in multi-span mode, and the
  full ranked recommendation list with quantified deltas.
- Multi-span mode replaces the single fiber-link graphic with a horizontal site-chain
  visualization, extending today's topology-card visual pattern.
- `dataConfidence` badges appear next to catalog-sourced fields/board names in both views.

## 10. Input validation & bug fixes

- Raman gain becomes a property of the selected amplification stage chain, not a
  free-floating field — structurally removes the "EDFA-only architecture with manually-set
  Raman gain" bug, because there is no architecture state independent of its stages anymore.
- The status/score contradiction is structurally removed: there is no more separate
  "architecture score" constant feeding a cosmetic decision score while a hardcoded rule
  overrides status — the binary verdict (§7) and its margin numbers are the only source of
  truth for both the badge and the record itself.
- All numeric inputs are clamped to their declared min/max on read (HTML attributes aren't
  enforced by browsers), with a visible inline warning when a typed value gets clamped.

## 11. Testing / verification

No test framework (static app, no build step). Add `test-physics.html`: a small
self-contained harness that loads `physics.js` and runs it against a handful of
hand-calculated reference scenarios (e.g., "400G QPSK, 200 km, G.652.D, terminal Raman →
expect OSNR within a stated range, verdict PASS"), printing pass/fail to the page. This is
a regression guard for future formula changes, not a full unit-test suite.

## 12. Phasing note (for the implementation plan)

This spec covers one cohesive feature area, but it's large. The implementation plan should
sequence it roughly as: (1) catalog research + data model, (2) physics engine + its test
harness, (3) unrepeatered topology wired to the new engine (replacing today's bugs),
(4) multi-span topology, (5) recommendation engine, (6) dual-view UI, (7) input validation
polish. Each phase should leave the app in a working state.
