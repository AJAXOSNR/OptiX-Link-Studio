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
