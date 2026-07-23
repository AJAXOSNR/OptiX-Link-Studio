const boardCatalog = {
  u: {
    name: "OSN 9800 U/M",
    lines: [
      { id: "n402", name: "TNU2N402PT52", rates: [100, 200, 400], formats: ["QPSK"], osnr: { 100: 11.2, 200: 13.2, 400: 15.2 }, penalty: 2.3, note: "2×100G/200G or 1×400G programmable coherent line board" },
      { id: "n504", name: "TNS2N504", rates: [100, 200, 400], formats: ["QPSK", "8QAM", "16QAM"], osnr: { 100: 11, 200: 14, 400: 18.5 }, penalty: 2.5, note: "High-density programmable line board; release compatibility required" },
      { id: "legacy", name: "TNU1N402PT53", rates: [100, 200, 400], formats: ["16QAM"], osnr: { 100: 13, 200: 17, 400: 22 }, penalty: 3.1, note: "Higher spectral efficiency, substantially shorter reach" }
    ],
    clients: ["TNV2T601 · 1×400GE", "TNV1T601 · 1×400GE", "TNV1T502 · 2×200G", "TNV8T404 · 4×100GE"]
  },
  k: {
    name: "OSN 9800 K36",
    lines: [
      { id: "n602", name: "TKE1N602", rates: [400], formats: ["QPSK"], osnr: { 400: 14.5 }, penalty: 2.1, note: "2-port 400G fixed-QPSK line board" },
      { id: "n604", name: "TKE1N604", rates: [100, 200, 400], formats: ["QPSK"], osnr: { 100: 10.8, 200: 12.8, 400: 14.6 }, penalty: 2.1, note: "4-port 100G/200G/400G fixed-QPSK line board" },
      { id: "n602p", name: "TKE1N602P", rates: [200, 400, 800], formats: ["QPSK", "16QAM"], osnr: { 200: 13, 400: 18, 800: 24 }, penalty: 2.7, note: "400G/800G programmable pluggable-module line board" }
    ],
    clients: ["TKE1T604 · 4×400GE/200GE", "TKE1T416 · 16×100GE/OTU4", "TKP1M608DM · 2×400G ponder"]
  }
};

const architectureCatalog = {
  raman: { name: "Terminal Super Raman", short: "HBA + Super Raman", raman: 16, preamp: 20, nf: 2.1, maxLoss: 52, score: 0 },
  hybrid: { name: "Hybrid terminal Raman", short: "OBU2 + RAU2", raman: 11, preamp: 20, nf: 3.2, maxLoss: 46, score: -2.3 },
  edfa: { name: "Terminal EDFA", short: "OBU1 + OAU1", raman: 0, preamp: 24, nf: 5.5, maxLoss: 34, score: -7 },
  ropa: { name: "Raman + ROPA", short: "HBA + RAU2 + ROPA", raman: 24, preamp: 20, nf: 1.6, maxLoss: 62, score: 2.2 }
};

const els = Object.fromEntries([...document.querySelectorAll("[id]")].map(el => [el.id, el]));
let lastResult = null;

function selectedLine() {
  return boardCatalog[els.platform.value].lines.find(b => b.id === els.lineBoard.value);
}

function populateBoards(preferred) {
  const family = boardCatalog[els.platform.value];
  els.lineBoard.innerHTML = family.lines.map(b => `<option value="${b.id}">${b.name}</option>`).join("");
  if (preferred && family.lines.some(b => b.id === preferred)) els.lineBoard.value = preferred;
  els.clientBoard.innerHTML = family.clients.map((b, i) => `<option value="${i}">${b}</option>`).join("");
  syncBoardCapabilities();
}

function syncBoardCapabilities() {
  const board = selectedLine();
  els.lineBoardNote.textContent = board.note;
  [...els.rate.options].forEach(o => o.disabled = !board.rates.includes(Number(o.value)));
  if (!board.rates.includes(Number(els.rate.value))) els.rate.value = board.rates.includes(400) ? "400" : String(board.rates[0]);
  [...els.modulation.options].forEach(o => o.disabled = !board.formats.includes(o.value));
  if (!board.formats.includes(els.modulation.value)) els.modulation.value = board.formats[0];
}

function getInputs() {
  return {
    platform: els.platform.value,
    board: selectedLine(),
    client: els.clientBoard.options[els.clientBoard.selectedIndex].text.split(" · ")[0],
    rate: Number(els.rate.value),
    modulation: els.modulation.value,
    distance: Number(els.distance.value),
    fiberType: els.fiberType.value,
    attenuation: Number(els.attenuation.value),
    passiveLoss: Number(els.passiveLoss.value),
    designMargin: Number(els.designMargin.value),
    architecture: els.architecture.value,
    launchPower: Number(els.launchPower.value),
    ramanGain: Number(els.ramanGain.value)
  };
}

function calculate() {
  const i = getInputs();
  const arch = architectureCatalog[i.architecture];
  const fiberLoss = i.distance * i.attenuation;
  const operatingLoss = fiberLoss + i.passiveLoss;
  const designLoss = operatingLoss + i.designMargin;
  const receiver = i.launchPower - operatingLoss + i.ramanGain + arch.preamp - 3.5;

  const rateOsnr = i.board.osnr[i.rate] ?? (i.modulation === "16QAM" ? 23 : 16);
  const modulationPenalty = i.modulation === "16QAM" ? 4.2 : i.modulation === "8QAM" ? 2.2 : 0;
  const distanceNoise = 10 * Math.log10(Math.max(i.distance, 40) / 80);
  const lossNoise = Math.max(0, operatingLoss - i.ramanGain - 25) * 0.19;
  const nonlinear = Math.max(0, i.launchPower - 18) * 0.45;
  const estimatedOsnr = 29.3 + arch.score - distanceNoise - lossNoise - nonlinear - modulationPenalty;
  const requiredOsnr = rateOsnr + i.board.penalty;
  const netMargin = estimatedOsnr - requiredOsnr - i.designMargin;
  const powerHeadroom = arch.maxLoss - designLoss;
  const combinedMargin = Math.min(netMargin, powerHeadroom);

  let status = "pass";
  if (combinedMargin < 0) status = "fail";
  else if (combinedMargin < 3) status = "conditional";
  if (i.architecture === "edfa" && i.distance > 120) status = "fail";

  lastResult = { ...i, arch, fiberLoss, operatingLoss, designLoss, receiver, estimatedOsnr, requiredOsnr, netMargin, powerHeadroom, combinedMargin, nonlinear, status };
  render(lastResult);
}

function render(r) {
  const statusText = r.status === "pass" ? "SCREENING PASS" : r.status === "conditional" ? "CONDITIONAL" : "DESIGN NOT CLOSED";
  els.statusPill.className = `status-pill ${r.status}`;
  els.statusPill.textContent = statusText;
  els.scenarioTitle.textContent = `${r.rate}G · ${r.distance} km`;
  els.architectureTitle.textContent = r.arch.name;
  els.distanceOut.value = `${r.distance} km`;
  els.topologySub.textContent = `${r.rate}G ${r.modulation} coherent service · dual fiber`;
  els.spectrumBadge.textContent = r.rate === 400 && r.modulation === "QPSK" ? "100 GHz flex-grid" : r.rate >= 400 ? "Flex-grid" : "50 GHz grid";
  els.distanceChip.textContent = `${r.distance} km · ${els.fiberType.options[els.fiberType.selectedIndex].text}`;
  for (const id of ["topLineA", "topLineB"]) els[id].textContent = r.board.name;
  for (const id of ["topClientA", "topClientB"]) els[id].textContent = r.client;
  for (const id of ["topAmpA", "topAmpB"]) els[id].textContent = r.arch.short;

  els.lossMetric.textContent = `${r.designLoss.toFixed(1)} dB`;
  els.lossDetail.textContent = `${r.fiberLoss.toFixed(1)} fiber + ${r.passiveLoss.toFixed(1)} passive + ${r.designMargin.toFixed(1)} margin`;
  els.osnrMetric.textContent = `${r.estimatedOsnr.toFixed(1)} dB`;
  els.osnrDetail.textContent = `Requirement ${r.requiredOsnr.toFixed(1)} dB`;
  els.marginMetric.textContent = `${r.combinedMargin >= 0 ? "+" : ""}${r.combinedMargin.toFixed(1)} dB`;
  els.marginDetail.textContent = r.powerHeadroom < r.netMargin ? "Limited by span-loss envelope" : "Limited by OSNR";
  els.rxMetric.textContent = `${r.receiver.toFixed(1)} dBm`;

  const steps = [
    { label: "Launch", value: r.launchPower, type: "gain" },
    { label: "Fiber loss", value: -r.fiberLoss, type: "loss" },
    { label: "Passive", value: -r.passiveLoss, type: "loss" },
    { label: "Raman", value: r.ramanGain, type: "gain" },
    { label: "Pre-EDFA", value: r.arch.preamp, type: "gain" },
    { label: "Terminal", value: -3.5, type: "loss" },
    { label: "Receiver", value: r.receiver, type: r.receiver > -15 ? "gain" : "loss" }
  ];
  const max = Math.max(...steps.map(s => Math.abs(s.value)), 1);
  els.waterfall.innerHTML = steps.map(s => `<div class="waterfall-item ${s.type}"><div class="waterfall-bar" style="height:${Math.max(5, Math.abs(s.value)/max*95)}px"></div><span>${s.label}<br><b>${s.value > 0 ? "+" : ""}${s.value.toFixed(1)}</b></span></div>`).join("");

  const rows = [
    ["Raw operating loss", `${r.operatingLoss.toFixed(1)} dB`],
    ["Raman on/off gain", `+${r.ramanGain.toFixed(1)} dB`, "positive"],
    ["Estimated OSNR", `${r.estimatedOsnr.toFixed(1)} dB`],
    ["Board OSNR + implementation", `${r.requiredOsnr.toFixed(1)} dB`],
    ["Nonlinear penalty estimate", `-${r.nonlinear.toFixed(1)} dB`, "negative"],
    ["Power-envelope headroom", `${r.powerHeadroom >= 0 ? "+" : ""}${r.powerHeadroom.toFixed(1)} dB`, r.powerHeadroom >= 0 ? "positive" : "negative"]
  ];
  els.budgetTable.innerHTML = rows.map(x => `<div class="budget-row"><span>${x[0]}</span><strong class="${x[2] || ""}">${x[1]}</strong></div>`).join("");

  const score = Math.max(0, Math.min(100, Math.round(68 + r.combinedMargin * 5)));
  els.decisionScore.textContent = `${score}/100`;
  els.decisionScore.style.color = r.status === "pass" ? "var(--green)" : r.status === "conditional" ? "var(--amber)" : "var(--red)";
  els.decisionTitle.textContent = r.status === "pass" ? "Feasible for vendor validation" : r.status === "conditional" ? "Feasible with tight margin" : "Architecture requires revision";
  els.decisionCopy.textContent = r.status === "pass"
    ? `The ${r.board.name} in ${r.rate}G ${r.modulation} mode closes this screening model over ${r.distance} km with ${r.combinedMargin.toFixed(1)} dB limiting margin. Terminal ${r.arch.name.toLowerCase()} is the recommended no-midspan architecture.`
    : r.status === "conditional"
      ? `The link closes mathematically, but the ${r.combinedMargin.toFixed(1)} dB limiting margin is below the preferred 3 dB operating reserve. Measured fiber data and Huawei pump optimisation are essential.`
      : `The selected ${r.modulation} configuration does not close the ${r.distance} km span with the current loss and amplification assumptions. Increase optical gain quality, select QPSK or move to a ROPA architecture.`;

  const recs = [];
  if (r.modulation !== "QPSK" && r.distance > 120) recs.push("Use QPSK for the long-span design; higher-order modulation consumes OSNR margin.");
  if (r.designLoss > 46 && r.arch.name !== architectureCatalog.ropa.name) recs.push("Evaluate ROPA if measured design loss remains above the terminal-Raman envelope.");
  if (r.ramanGain < 14 && r.distance >= 180) recs.push("The assumed Raman gain is low for this distance; validate the supported pump configuration.");
  recs.push(`Confirm ${r.board.name} and ${r.client} against the installed software release and slot map.`);
  recs.push("Import bidirectional OTDR traces and connector reflectance into the Huawei delivery design.");
  recs.push("Run full-fill and single-channel cases; amplifier loading changes output power and OSNR.");
  els.recommendations.innerHTML = recs.slice(0, 4).map(x => `<div class="recommendation"><span>✓</span><p>${x}</p></div>`).join("");
  renderAlternatives(r);
}

function renderAlternatives(r) {
  const options = [
    { id: "current", tag: "SELECTED", title: `${r.board.name} · ${r.modulation}`, copy: `${r.arch.name}; ${r.combinedMargin.toFixed(1)} dB limiting margin.`, apply: null },
    { id: "qpsk", tag: "REACH OPTIMISED", title: r.platform === "k" ? "TKE1N602 · QPSK" : "TNU2N402PT52 · QPSK", copy: "Best long-span resilience and the recommended baseline for 400G/200 km.", apply: () => applyAlternative(r.platform === "k" ? "n602" : "n402", "QPSK", "raman") },
    { id: "ropa", tag: "LOSS OPTIMISED", title: "QPSK · Raman + ROPA", copy: "Higher-loss contingency when terminal Raman does not provide enough envelope.", apply: () => applyAlternative(r.platform === "k" ? "n602" : "n402", "QPSK", "ropa") }
  ];
  els.alternatives.innerHTML = options.map(o => `<button class="alternative ${o.id === "current" ? "active" : ""}" data-alt="${o.id}"><small>${o.tag}</small><strong>${o.title}</strong><p>${o.copy}</p></button>`).join("");
  options.forEach(o => {
    if (o.apply) els.alternatives.querySelector(`[data-alt="${o.id}"]`).addEventListener("click", o.apply);
  });
}

function applyAlternative(board, modulation, architecture) {
  if (boardCatalog[els.platform.value].lines.some(b => b.id === board)) els.lineBoard.value = board;
  syncBoardCapabilities();
  els.modulation.value = modulation;
  els.architecture.value = architecture;
  if (architecture === "ropa") els.ramanGain.value = 24;
  else els.ramanGain.value = architectureCatalog[architecture].raman;
  calculate();
}

function reset() {
  els.platform.value = "u";
  populateBoards("n402");
  els.rate.value = "400";
  els.modulation.value = "QPSK";
  els.distance.value = "200";
  els.fiberType.value = "g652";
  els.attenuation.value = "0.21";
  els.passiveLoss.value = "3";
  els.designMargin.value = "3";
  els.architecture.value = "raman";
  els.launchPower.value = "19";
  els.ramanGain.value = "16";
  calculate();
}

els.platform.addEventListener("change", () => { populateBoards(); calculate(); });
els.lineBoard.addEventListener("change", () => { syncBoardCapabilities(); calculate(); });
els.rate.addEventListener("change", calculate);
els.modulation.addEventListener("change", calculate);
els.distance.addEventListener("input", () => { els.distanceOut.value = `${els.distance.value} km`; calculate(); });
els.architecture.addEventListener("change", () => { els.ramanGain.value = architectureCatalog[els.architecture.value].raman; calculate(); });
["clientBoard", "fiberType", "attenuation", "passiveLoss", "designMargin", "launchPower", "ramanGain"].forEach(id => els[id].addEventListener("input", calculate));
els.runBtn.addEventListener("click", calculate);
els.resetBtn.addEventListener("click", reset);
els.printBtn.addEventListener("click", () => window.print());

reset();
