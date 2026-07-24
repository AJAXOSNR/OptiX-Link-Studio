(function () {
  "use strict";
  const OLS = window.OLS;
  const els = OLS.els;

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

  let topologyMode = "unrepeatered";
  let sites = [
    { distanceKm: 80, fiberTypeId: "g652", ampModuleId: "oacu25s", ampGainDb: 22, ramanEnabled: false },
    { distanceKm: 80, fiberTypeId: "g652", ampModuleId: "oacu25s", ampGainDb: 22, ramanEnabled: false }
  ];

  function getInputs() {
    ["distance", "attenuation", "passiveLoss", "designMargin", "launchPower", "ramanGain", "boosterGain", "preampGain"]
      .forEach((id) => clampWithWarning(els[id]));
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
      boosterModule: OLS.ui.selectedAmplifierModule(els.boosterModule),
      boosterGainDb: Number(els.boosterGain.value),
      bypassBooster: els.bypassBooster.checked,
      preampModule: OLS.ui.selectedAmplifierModule(els.preampModule),
      preampGainDb: Number(els.preampGain.value),
      ramanEnabled: els.ramanEnabled.checked,
      launchPowerDbm: Number(els.launchPower.value),
      ramanOnOffGainDb: Number(els.ramanGain.value),
      pdlDb: OLS.ui.selectedPdlDb()
    };
  }

  function calculateUnrepeatered() {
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
      boosterGainDb: i.bypassBooster ? 0 : i.boosterGainDb,
      boosterNfDb: i.bypassBooster ? 0 : i.boosterModule.nfDb,
      boosterLabel: i.bypassBooster ? "None (direct launch)" : i.boosterModule.name,
      preampLabel: i.preampModule.name,
      fiberLabel: `${i.distanceKm} km ${els.fiberType.options[els.fiberType.selectedIndex].text}`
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

    const minMargin = Math.min(verdict.osnrMarginDb, verdict.powerMarginDb);
    let topRecommendation = null;
    if (!verdict.pass || minMargin < 1) {
      const scenarioForRecommender = {
        platformId: i.platformId, boardId: i.board.id, rate: i.rate, modulation: i.modulation,
        distanceKm: i.distanceKm, fiberTypeId: i.fiberTypeId, attenuationDbPerKm: i.attenuationDbPerKm,
        passiveLossDb: i.passiveLossDb, designMarginDb: i.designMarginDb,
        launchPowerDbm: i.launchPowerDbm, ramanOnOffGainDb: i.ramanOnOffGainDb,
        boosterModuleId: i.boosterModule.id, boosterGainDb: i.boosterGainDb,
        preampModuleId: i.preampModule.id, preampGainDb: i.preampGainDb,
        ramanEnabled: i.ramanEnabled,
        pdlDb: i.pdlDb
      };
      const recommendations = OLS.recommender.findImprovements(scenarioForRecommender);
      OLS.ui.renderRecommendations(recommendations);
      topRecommendation = recommendations[0] || null;
    } else {
      OLS.ui.renderRecommendations(null); // comfortable pass -- recommender not run, nothing to fix
    }

    OLS.ui.render({
      ...i,
      fiberLossDb,
      designLossDb,
      osnrDb: linkResult.osnrDb,
      receiverInputDbm: linkResult.receiverInputDbm,
      requiredOsnrDb,
      verdict,
      topRecommendation,
      trace: linkResult.trace,
      topologyMode: "unrepeatered"
    });
  }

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
    const sitesForDiagram = sites.map((s) => {
      const ampModule = platform.amplifierModules.find((m) => m.id === s.ampModuleId);
      return { distanceKm: s.distanceKm, ramanEnabled: s.ramanEnabled, ampModuleName: ampModule.name };
    });
    const totalDistanceKm = sites.reduce((sum, s) => sum + s.distanceKm, 0);
    const fiberLossDb = siteInputs.reduce((sum, s) => sum + OLS.physics.spanLossDb(s.distanceKm, s.attenuationDbPerKm), 0);
    const passiveLossDb = siteInputs.reduce((sum, s) => sum + s.passiveLossDb, 0);
    const designLossDb = fiberLossDb + passiveLossDb + i.designMarginDb;

    const built = OLS.topology.buildMultiSpanChain({
      launchPowerDbm: i.launchPowerDbm,
      sites: siteInputs,
      boosterGainDb: i.bypassBooster ? 0 : i.boosterGainDb,
      boosterNfDb: i.bypassBooster ? 0 : i.boosterModule.nfDb,
      boosterLabel: i.bypassBooster ? "None (direct launch)" : i.boosterModule.name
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
      requiredOsnrDb, verdict, topRecommendation: null, trace: linkResult.trace,
      topologyMode: "multiSpan", siteCount: sites.length, sitesForDiagram
    });
    OLS.ui.renderSiteCards(sites);
  }

  function calculate() {
    if (topologyMode === "unrepeatered") calculateUnrepeatered();
    else calculateMultiSpan();
  }

  function reset() {
    OLS.ui.setView("executive");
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
    OLS.ui.populateAmplifierSelects();
    els.boosterModule.value = "oacu21s";
    els.bypassBooster.checked = false;
    els.preampModule.value = "oacu32s";
    els.ramanEnabled.checked = true;
    OLS.ui.syncAmplifierCapabilities();
    els.launchPower.value = "19";
    calculate();
  }

  els.platform.addEventListener("change", () => {
    OLS.ui.populateBoardSelects();
    OLS.ui.syncBoardCapabilities();
    OLS.ui.populateAmplifierSelects();
    OLS.ui.syncAmplifierCapabilities();
    // Multi-span sites hold their own ampModuleId, independent of the shared booster/preamp
    // selects repopulated above -- a site's module choice from the previous platform may not
    // exist in the new platform's amplifierModules, so it must be remapped explicitly here.
    const platform = OLS.catalog.platforms[els.platform.value];
    if (!platform.amplifierModules.some((m) => m.id === sites[0].ampModuleId)) {
      const fallbackModuleId = platform.amplifierModules[0].id;
      sites.forEach((s) => { s.ampModuleId = fallbackModuleId; });
    }
    calculate();
  });
  els.lineBoard.addEventListener("change", () => { OLS.ui.syncBoardCapabilities(); calculate(); });
  els.rate.addEventListener("change", calculate);
  els.modulation.addEventListener("change", calculate);
  els.distance.addEventListener("input", () => { els.distanceOut.value = `${els.distance.value} km`; calculate(); });
  els.architecturePreset.addEventListener("change", () => {
    if (els.architecturePreset.value) {
      const presetId = els.architecturePreset.value;
      OLS.ui.applyAmplifierPreset(presetId);
      if (topologyMode === "multiSpan") {
        const preset = OLS.ui.getAmplifierPreset(presetId);
        sites.forEach((s) => { s.ampModuleId = preset.preampModuleId; s.ramanEnabled = preset.ramanEnabled; });
        OLS.ui.renderSiteCards(sites);
      }
      els.architecturePreset.value = "";
      calculate();
    }
  });
  els.boosterModule.addEventListener("change", () => { OLS.ui.syncAmplifierCapabilities(); calculate(); });
  els.bypassBooster.addEventListener("change", () => { OLS.ui.syncAmplifierCapabilities(); calculate(); });
  els.preampModule.addEventListener("change", () => { OLS.ui.syncAmplifierCapabilities(); calculate(); });
  els.ramanEnabled.addEventListener("change", () => { OLS.ui.syncAmplifierCapabilities(); calculate(); });
  els.pdlTier.addEventListener("change", calculate);
  ["clientBoard", "fiberType", "attenuation", "passiveLoss", "designMargin", "launchPower", "ramanGain", "boosterGain", "preampGain"]
    .forEach((id) => els[id].addEventListener("input", calculate));
  els.runBtn.addEventListener("click", calculate);
  els.resetBtn.addEventListener("click", reset);
  els.printBtn.addEventListener("click", () => window.print());
  els.tabExecutive.addEventListener("click", () => OLS.ui.setView("executive"));
  els.tabEngineering.addEventListener("click", () => OLS.ui.setView("engineering"));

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
    const defaultModuleId = OLS.catalog.platforms[els.platform.value].amplifierModules[0].id;
    sites.push({ distanceKm: 80, fiberTypeId: "g652", ampModuleId: defaultModuleId, ampGainDb: 22, ramanEnabled: false });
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
    if (e.target.classList.contains("site-amp-module")) sites[idx].ampModuleId = e.target.value;
    if (e.target.classList.contains("site-amp-gain")) sites[idx].ampGainDb = Number(e.target.value);
    if (e.target.classList.contains("site-raman")) sites[idx].ramanEnabled = e.target.checked;
    calculate();
  });

  reset();
})();
