const test = require("node:test");
const assert = require("node:assert/strict");

global.window = global;
require("./model.js");

const { evaluateAnswer } = global.ChispasModel;

test("rarer answers receive higher inverse-percentile scores", () => {
  const colors = [
    { name: "blanco", score: 0.4 },
    { name: "azul", score: 0.3 },
    { name: "carmesí", score: 0.1 },
    { name: "raro uno", score: 0 },
    { name: "raro dos", score: 0 },
  ];

  assert.equal(evaluateAnswer("blanco", colors).score, 20);
  assert.equal(evaluateAnswer("azul", colors).score, 40);
  assert.equal(evaluateAnswer("carmesi", colors).score, 60);
  assert.equal(evaluateAnswer("raro uno", colors).score, 100);
  assert.equal(evaluateAnswer("raro dos", colors).score, 100);
});

test("answers absent from the database are not mapped through aliases", () => {
  const result = evaluateAnswer("aquamarina", [
    { name: "aguamarina", score: 0.01 },
  ]);

  assert.equal(result.found, false);
  assert.equal(result.score, 0);
});
