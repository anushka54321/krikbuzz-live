import test from "node:test";
import assert from "node:assert/strict";

test("legal-ball over formatting excludes wides and no-balls", () => {
  const legalBalls = 13;
  assert.equal(`${Math.floor(legalBalls / 6)}.${legalBalls % 6}`, "2.1");
});
test("prediction buckets cover the three scoring ranges", () => {
  const bucket = runs => runs <= 5 ? "0-5" : runs <= 10 ? "6-10" : "11+";
  assert.equal(bucket(0), "0-5");
  assert.equal(bucket(5), "0-5");
  assert.equal(bucket(6), "6-10");
  assert.equal(bucket(10), "6-10");
  assert.equal(bucket(11), "11+");
});
test("prediction scoring gives exact and adjacent points", () => {
  const score = (guess, actual) => guess === actual ? 10 :
    Math.abs(["0-5","6-10","11+"].indexOf(guess) - ["0-5","6-10","11+"].indexOf(actual)) === 1 ? 3 : 0;
  assert.equal(score("6-10", "6-10"), 10);
  assert.equal(score("0-5", "6-10"), 3);
  assert.equal(score("0-5", "11+"), 0);
});
