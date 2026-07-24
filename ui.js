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
    els.pdlTier.value = board.defaultPdlTier;
    els.pdlToleranceNote.textContent =
      `Board PDL tolerance ~${board.pdlToleranceDb} dB (estimated, informational -- not gated)`;
  }

  function selectedPdlDb() {
    const board = selectedLineBoard();
    return board.pdlFieldOptions[els.pdlTier.value];
  }

  function populateAmplifierSelects() {
    const platform = OLS.catalog.platforms[els.platform.value];
    const options = platform.amplifierModules.map((m) => `<option value="${m.id}">${m.name}</option>`).join("");
    els.boosterModule.innerHTML = options;
    els.preampModule.innerHTML = options;
    // Quick presets are only defined against the um platform's real TNG2/OACU module ids
    // (see AMPLIFIER_PRESETS) -- disabled elsewhere rather than silently no-op-ing on a
    // platform whose amplifierModules don't contain those ids.
    els.architecturePreset.disabled = els.platform.value !== "um";
    els.architecturePreset.value = "";
  }

  function selectedAmplifierModule(selectEl) {
    const platform = OLS.catalog.platforms[els.platform.value];
    return platform.amplifierModules.find((m) => m.id === selectEl.value);
  }

  function syncAmplifierCapabilities() {
    els.boosterModule.disabled = els.bypassBooster.checked;
    els.boosterGain.disabled = els.bypassBooster.checked;
    if (els.bypassBooster.checked) {
      els.boosterGain.value = "0";
      els.boosterModuleNote.textContent = "Direct launch -- no booster stage (bypassed)";
    } else {
      const booster = selectedAmplifierModule(els.boosterModule);
      els.boosterModuleNote.textContent =
        `${booster.note} (gain ${booster.gainRangeDb[0]}-${booster.gainRangeDb[1]} dB, NF ${booster.nfDb} dB, ${booster.dataConfidence})`;
      els.boosterGain.min = String(booster.gainRangeDb[0]);
      els.boosterGain.max = String(booster.gainRangeDb[1]);
      els.boosterGain.value = String(booster.defaultGainDb);
    }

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

  // Quick-preset shortcuts (restored from the pre-rewrite architecturePresets, mapped onto
  // real TNG2/OACU modules from the um platform's catalog). "ropa" was dropped -- no real
  // module in this catalog matches its old 1.6 dB NF (a distributed-EDF mechanism, not a
  // lumped-amp gain/NF trade-off), so keeping it would mean either fabricating a number or
  // silently under-delivering on a name that used to mean something specific.
  const AMPLIFIER_PRESETS = {
    raman: { name: "Terminal Super Raman", boosterModuleId: "oacu21s", bypassBooster: false,
      preampModuleId: "oacu32s", ramanEnabled: true, ramanOnOffGainDb: 16 },
    hybrid: { name: "Hybrid terminal Raman", boosterModuleId: "oacu14s", bypassBooster: false,
      preampModuleId: "oacu25s", ramanEnabled: true, ramanOnOffGainDb: 11 },
    edfa: { name: "Terminal EDFA only", boosterModuleId: "oacu21s", bypassBooster: false,
      preampModuleId: "oacu32s", ramanEnabled: false, ramanOnOffGainDb: 0 },
    ramanOnly: { name: "Raman preamp only (no booster)", boosterModuleId: "oacu21s", bypassBooster: true,
      preampModuleId: "oacu32s", ramanEnabled: true, ramanOnOffGainDb: 16 }
  };

  function getAmplifierPreset(presetId) {
    return AMPLIFIER_PRESETS[presetId];
  }

  function applyAmplifierPreset(presetId) {
    const preset = AMPLIFIER_PRESETS[presetId];
    if (!preset) return;
    els.boosterModule.value = preset.boosterModuleId;
    els.bypassBooster.checked = preset.bypassBooster;
    els.preampModule.value = preset.preampModuleId;
    els.ramanEnabled.checked = preset.ramanEnabled;
    syncAmplifierCapabilities();
    if (preset.ramanEnabled) els.ramanGain.value = String(preset.ramanOnOffGainDb);
  }

  let currentView = "executive";

  function setView(viewName) {
    currentView = viewName;
    els.tabExecutive.classList.toggle("active", viewName === "executive");
    els.tabEngineering.classList.toggle("active", viewName === "engineering");
    els.executiveOnly.style.display = viewName === "executive" ? "" : "none";
    els.engineeringOnly.style.display = viewName === "engineering" ? "" : "none";
  }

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
      flowNode("BOOSTER", r.bypassBooster ? "None (bypassed)" : r.boosterModule.name, "amp")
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

  function render(r) {
    renderSignalFlow(r);
    renderSignalFlowEngineering(r);
    const statusText = r.verdict.pass ? "SCREENING PASS" : "DESIGN NOT CLOSED";
    els.statusPill.className = `status-pill ${r.verdict.pass ? "pass" : "fail"}`;
    els.statusPill.textContent = statusText;
    els.scenarioTitle.textContent = `${r.rate}G · ${r.distanceKm} km`;
    const architectureSummary = `${r.bypassBooster ? "Direct launch" : r.boosterModule.name} + ${r.preampModule.name}${r.ramanEnabled ? " + Raman" : ""}`;
    els.architectureTitle.textContent = architectureSummary;
    els.distanceOut.value = `${r.distanceKm} km`;
    els.topologySub.textContent = `${r.rate}G ${r.modulation} coherent service · dual fiber`;
    els.topologyHeading.textContent = r.topologyMode === "multiSpan"
      ? `Multi-span link (${r.siteCount} sites)`
      : "Unrepeatered bidirectional span";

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

    els.spectrumBadge.textContent = r.rate === 400 && r.modulation === "QPSK" ? "100 GHz flex-grid" : r.rate >= 400 ? "Flex-grid" : "50 GHz grid";

    const effectiveRamanGain = r.ramanEnabled ? r.ramanOnOffGainDb : 0;
    const steps = [
      { label: "Launch", value: r.launchPowerDbm, type: "gain" },
      { label: "Booster gain", value: r.bypassBooster ? 0 : r.boosterGainDb, type: "gain" },
      { label: "Fiber + passive loss", value: -(r.fiberLossDb + r.passiveLossDb), type: "loss" },
      { label: "Raman gain", value: effectiveRamanGain, type: "gain" },
      { label: "Preamp gain", value: r.preampGainDb, type: "gain" },
      { label: "Receiver", value: r.receiverInputDbm, type: r.receiverInputDbm > r.board.rxSensitivityDbm ? "gain" : "loss" }
    ];
    const max = Math.max(...steps.map((s) => Math.abs(s.value)), 1);
    els.waterfall.innerHTML = steps.map((s) => `<div class="waterfall-item ${s.type}"><div class="waterfall-bar" style="height:${Math.max(5, Math.abs(s.value) / max * 95)}px"></div><span>${s.label}<br><b>${s.value > 0 ? "+" : ""}${s.value.toFixed(1)}</b></span></div>`).join("");

    const operatingLossDb = r.fiberLossDb + r.passiveLossDb;
    const pdlPenaltyDb = OLS.physics.pdlPenaltyDb(r.pdlDb);
    const rows = [
      ["Raw operating loss", `${operatingLossDb.toFixed(1)} dB`],
      ["Raman on/off gain", `+${effectiveRamanGain.toFixed(1)} dB`, "positive"],
      ["Estimated OSNR", `${r.osnrDb.toFixed(1)} dB`],
      ["Assumed field PDL", `${r.pdlDb.toFixed(2)} dB -> +${pdlPenaltyDb.toFixed(2)} dB required-OSNR penalty`],
      ["Board OSNR + implementation", `${r.requiredOsnrDb.toFixed(1)} dB`],
      ["OSNR margin (design margin applied)", `${r.verdict.osnrMarginDb >= 0 ? "+" : ""}${r.verdict.osnrMarginDb.toFixed(1)} dB`, r.verdict.osnrMarginDb >= 0 ? "positive" : "negative"],
      ["Receiver power margin", `${r.verdict.powerMarginDb >= 0 ? "+" : ""}${r.verdict.powerMarginDb.toFixed(1)} dB`, r.verdict.powerMarginDb >= 0 ? "positive" : "negative"]
    ];
    els.budgetTable.innerHTML = rows.map((x) => `<div class="budget-row"><span>${x[0]}</span><strong class="${x[2] || ""}">${x[1]}</strong></div>`).join("");

    els.execTitle.textContent = r.verdict.pass ? "Feasible for vendor validation" : "Not feasible as configured";
    els.execBadge.textContent = r.verdict.pass ? "PASS" : "FAIL";
    els.execBadge.style.color = r.verdict.pass ? "var(--green)" : "var(--red)";
    els.execCopy.textContent = r.verdict.pass
      ? `This link closes with its full design margin intact. Binding constraint: ${r.verdict.bindingConstraint === "power" ? "receiver power range" : "OSNR"}.`
      : `This link does not close as configured. Binding constraint: ${r.verdict.bindingConstraint === "power" ? "receiver power range" : "OSNR"} — see Recommendations.`;
    els.execConfidenceNote.textContent = `Based on published + estimated OSN 9800 specs (${r.board.dataConfidence}) — vendor NCE validation required before delivery design.`;

    if (r.topRecommendation) {
      els.execTopAction.style.display = "";
      els.execTopAction.innerHTML = `<strong>Recommended:</strong> ${r.topRecommendation.description} <span class="effort-badge ${r.topRecommendation.effort.toLowerCase()}">${r.topRecommendation.effort} effort</span>`;
    } else {
      els.execTopAction.style.display = "none";
    }
  }

  function renderRecommendations(results) {
    // `results === "multiSpanUnsupported"` means multi-span mode's stated scope limit --
    // the recommender doesn't run for multi-span yet, regardless of whether the multi-span
    // verdict passed or failed. This must NEVER be conflated with the comfortable-pass
    // message below: a failing multi-span link showing "comfortable margin, no change
    // needed" would recreate the exact status/verdict contradiction this project exists
    // to eliminate.
    if (results === "multiSpanUnsupported") {
      els.recommendationsTitle.textContent = "Recommendations unavailable in multi-span mode";
      els.recommendations.innerHTML = `<p style="font-size:11px;color:var(--muted)">The recalculation-based recommender only evaluates the unrepeatered topology today. Switch to Unrepeatered mode for quantified fix suggestions.</p>`;
      return;
    }
    // `results === null` means the recommender was never run because the scenario is a
    // comfortable pass -- distinct from `results === []`, which means it ran and genuinely
    // found nothing. Conflating the two would show the alarming "architecture-level
    // redesign needed" copy on a healthy passing scenario.
    if (results === null) {
      els.recommendationsTitle.textContent = "Feasible configurations";
      els.recommendations.innerHTML = `<p style="font-size:11px;color:var(--muted)">Comfortable margin on the current configuration — no catalog change is needed.</p>`;
      return;
    }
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

  OLS.ui = { populateBoardSelects, selectedLineBoard, selectedClientBoard, selectedPdlDb, syncBoardCapabilities, populateAmplifierSelects, selectedAmplifierModule, syncAmplifierCapabilities, applyAmplifierPreset, getAmplifierPreset, render, renderRecommendations, renderSiteCards, badgeHtml, setView };
})();
