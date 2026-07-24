const test = require("node:test");
const assert = require("node:assert/strict");
const catalog = require("../data/catalog.js");

function allLineBoards() {
  return Object.values(catalog.platforms).flatMap((p) => p.lines);
}

test("every line board declares a PDL field-options contract: clean < typical < degraded", () => {
  for (const board of allLineBoards()) {
    assert.ok(board.pdlFieldOptions, `${board.name} missing pdlFieldOptions`);
    const { clean, typical, degraded } = board.pdlFieldOptions;
    assert.ok(typeof clean === "number" && typeof typical === "number" && typeof degraded === "number",
      `${board.name} pdlFieldOptions values must be numbers`);
    assert.ok(clean < typical && typical < degraded,
      `${board.name} pdlFieldOptions must be strictly ascending, got ${clean}/${typical}/${degraded}`);
  }
});

test("every line board's defaultPdlTier names one of its own pdlFieldOptions keys", () => {
  for (const board of allLineBoards()) {
    assert.ok(board.defaultPdlTier in board.pdlFieldOptions,
      `${board.name} defaultPdlTier "${board.defaultPdlTier}" is not a key of its pdlFieldOptions`);
  }
});

test("every line board declares a positive pdlToleranceDb", () => {
  for (const board of allLineBoards()) {
    assert.ok(typeof board.pdlToleranceDb === "number" && board.pdlToleranceDb > 0,
      `${board.name} missing/invalid pdlToleranceDb`);
  }
});

test("new TNS3N602AF4 board is present in the um platform's lines with the extracted planning values", () => {
  const board = catalog.platforms.um.lines.find((b) => b.id === "n602af4");
  assert.ok(board, "n602af4 (TNS3N602AF4) not found in um.lines");
  assert.equal(board.name, "TNS3N602AF4");
  assert.deepEqual(board.rates, [400]);
  assert.deepEqual(board.formats, ["QPSK"]);
  assert.equal(board.osnrRequiredDb[400], 15.5);
  assert.equal(board.rxSensitivityDbm, -18);
  assert.equal(board.rxOverloadDbm, 0);
  assert.equal(board.pdlToleranceDb, 4);
  assert.equal(board.dataConfidence, "estimated");
});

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
