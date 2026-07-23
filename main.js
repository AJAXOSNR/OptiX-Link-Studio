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
      kNli: fiber.nonlinearCoeffPerWKm * 0.0016, // scales published gamma into the k_NLI proxy used by physics.nonlinearSnrDb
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
