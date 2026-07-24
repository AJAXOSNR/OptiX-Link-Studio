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
