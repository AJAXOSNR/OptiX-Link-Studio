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
            implPenaltyDb, note,
            rxSensitivityDbm, rxOverloadDbm,   // real per-board receiver operating range
            dataConfidence: "published" | "estimated" }],
  clients: [{ id, name, dataConfidence }]
}
ampModule: { id, name, family: "booster"|"raman"|"preamp"|"ropa",
             gainDb, noiseFigureDb, maxOutputDbm, dataConfidence }
fiberType: { id, name, attenuationRange: [min,max], dispersionPsNmKm,
             effectiveAreaUm2, nonlinearCoeffPerWKm, dataConfidence }
```

`rxSensitivityDbm` (minimum usable input power) and `rxOverloadDbm` (maximum before
saturation/damage) are real coherent-receiver datasheet specs — they drive the loss-limit
check in §7, replacing the earlier flat "max loss per architecture" idea.

### 4.2 Breadth

- Platforms: U32/U64/M24 (unified "U/M" family, as today), K36 Kepler, **new** K12 Kepler
  (smaller-chassis variant sharing K36's line-board portfolio). *(Corrected during
  implementation: an earlier draft of this line proposed a "T64/T32 long-haul family" —
  that's an OSN 8800 platform, not OSN 9800, and was never added to the catalog. See
  plan Task 6's research note.)*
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

### 6.2 OSNR via per-stage reciprocal budgeting (replaces the "architecture score" fudge)

**Revision note:** an earlier draft of this section used a raw Friis noise-figure cascade
plus a separate loss subtraction (`P_launch - TotalLoss - NF_total + 58`). On review this
double-counts span loss if `NF_total` already folds loss in via the passive-element
convention (`NF(dB) = Loss(dB)` for a lossy passive stage) — and if it doesn't, the formula
is simply incomplete. Replaced with the standard method actually used for budgeting OSNR
across a chain of *dissimilar* stages (which is what booster → Raman-assisted span → preamp
is — not a run of identical repeated spans):

For every stage `i` in the physical chain (booster, Raman-assisted span, preamp, or
per-site inline amp), compute its own local contribution from its own local input power and
its own noise figure:

```
P_in,i(dBm)  = launch power arriving at that stage (after all preceding gains/losses)
OSNR_i(dB)   = P_in,i(dBm) - NF_i(dB) + K_ASE
```

`K_ASE` (≈58 dB) is the standard ASE reference constant, `-10*log10(h·ν·Δν_ref)` at 1550 nm.
Its exact value depends on reference-bandwidth convention (0.1 nm vs. 12.5 GHz aren't
exactly equal) and single- vs. dual-polarization ASE reference — it is computed and
documented in code from first principles, not hardcoded from memory.

Once injected, a stage's noise is amplified/attenuated identically to the signal by every
later element in the chain, so its *relative* contribution to the final OSNR is fixed at
the moment it's injected. That's why combination across stages is a simple reciprocal sum,
not a further cascade:

```
1 / OSNR_total(linear) = Σ_i  1 / OSNR_i(linear)
```

This is the standard multi-amplifier OSNR-budgeting method used in optical transmission
engineering, and it is unambiguous — no loss term appears twice.

**Distributed Raman:** modeled as its own stage spanning the fiber segment it protects, with
an effective noise figure `NF_effective_dB = SpanLossDb - k_raman * ramanOnOffGainDb`,
floored at a documented minimum (e.g. -1 dB) so it can never imply unphysical noiseless
amplification. `SpanLossDb` is that segment's own fiber+passive loss (i.e., without Raman,
this stage's NF equals its loss — a purely passive span's degradation); Raman buys back
noise figure roughly in proportion to its on/off gain, per the cited Raman-amplifier
literature. `k_raman` and the floor are cited modeling assumptions, explicitly labeled as a
simplification in both code comments and the Engineering-detail UI. `P_in,i` for this stage
is computed the same way as any other stage — the launch power arriving at the start of
that span segment.

### 6.3 Nonlinear penalty (simplified GN-model-style term — explicit scope boundary)

The full closed-form GN-model requires channel bandwidth, channel spacing, and full-fill
channel count, none of which this tool currently models. Rather than implement a partial
version of that formula and risk presenting wrong precision as vendor-grade, this uses a
scoped-down term that preserves the physically important behaviors the current heuristic
gets wrong.

**Revision note:** an earlier draft expressed the nonlinear penalty as a dB value directly
proportional to `P^3`. Re-derived on review: nonlinear noise *power* scales as `P^3` (the
correct, standard GN-model result), but SNR is signal/noise = `P / P^3 = 1/P^2` — so the
resulting nonlinear SNR degrades as **P⁻², not P⁻³**. Getting this exponent wrong would
silently break the single most important qualitative signature the GN-model is known for:
the existence of an optimum launch power (ASE-limited below it, nonlinear-limited above
it). Fixed by defining the nonlinear *noise power* explicitly (∝P³) and deriving an SNR
from it, then folding that SNR into the same reciprocal-sum budget as §6.2 — exactly how
real system-margin calculations combine ASE and nonlinear noise:

```
L_eff_km          = (1 - 10^(-α*L/10)) / (α * ln(10)/10)          // standard effective length
N_NLI,i           = k_NLI(fiberType) * P_launch_mW^3 * L_eff_km / L_ref_km   // noise power, ∝ P^3
SNR_NLI,i(linear) = P_launch_mW / N_NLI,i                                    // ⇒ scales as 1/P^2
```

`k_NLI` is derived per fiber type from its published nonlinear coefficient (γ, folded in as
γ²) and effective area, calibrated against a reference span length `L_ref_km` so it can be
reasonably estimated without needing full symbol-rate/channel-spacing/channel-count inputs
(explicitly out of scope — see below). `SNR_NLI,i` joins the same total budget as §6.2:

```
1 / OSNR_total(linear) = Σ_i 1/OSNR_ASE,i(linear)  +  Σ_spans 1/SNR_NLI,span(linear)
```

This is **explicitly labeled in the UI** ("planning-grade nonlinear approximation — not a
validated GN-model simulation") rather than presented as the full model. It correctly
captures: the P⁻² nonlinear SNR degradation law (and hence a real optimum-launch-power
behavior), per-fiber-type dependence, and — the key gap in today's app — **incoherent
accumulation across multiple spans** via the same reciprocal sum, so a 4×100 km multi-span
link is correctly penalized more than a single 400 km span.

### 6.4 Required OSNR
Per-board, per-rate published/estimated OSNR requirement (from catalog) plus modulation
penalty (QPSK/8QAM/16QAM) plus board implementation penalty — same shape as today, sourced
from the expanded catalog instead of a single flat table.

## 7. Binary decision

**Revision note:** the earlier draft defined the loss-limit check as `archMaxLoss -
designLoss`, borrowing a flat "max loss" constant from the old flattened-architecture-preset
model. That constant has no home once amplification is decomposed into a real stage chain
(§6) — there's no single number left to check against. Replaced with the physically real
constraint: the **receiver's actual sensitivity/overload input-power range**, a genuine
per-board catalog spec (`rxSensitivityDbm` / `rxOverloadDbm`, §4.1), not a modeled constant.

```
receiverInputDbm = P_launch - Σ(all losses) + Σ(all stage gains, incl. Raman/preamp)
powerMargin      = min(receiverInputDbm - rxSensitivityDbm,
                        rxOverloadDbm    - receiverInputDbm)
osnrMargin       = estimatedOsnr - requiredOsnr - designMargin      // estimatedOsnr from §6.2/6.3
PASS  iff  osnrMargin >= 0  AND  powerMargin >= 0
FAIL  otherwise
```

No third state. The UI shows which of the two is binding (kept from today's "Limited by
span-loss / Limited by OSNR" note, now authoritative rather than cosmetic, since it's
derived from the same two numbers driving the verdict) — and this version ties "loss-
limited" to the same receiver-input metric the UI already surfaces today, sourced from real
per-board specs rather than an architecture-preset constant.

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
