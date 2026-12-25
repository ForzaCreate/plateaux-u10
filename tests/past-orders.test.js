import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { buildTeams, isPastOrder } from "../js/fixtures.js";

// Ordres proposés par défaut par le code de chacun de ces commits (sans « même club »), tels quels.
const PROPOSALS = JSON.parse(readFileSync(new URL("fixtures/past-proposals.json", import.meta.url)));
const parse = (order) => order.split(" ").map((id) => ({ id, a: id.slice(0, 4), b: id.slice(5), mode: "full" }));
const squad = (sizes) => buildTeams(sizes.map((teams, i) => ({ name: `Club ${i}`, teams, color: "#000000" })));

for (const commit of ["b102c79", "01f7583", "48708c1", "822913e"]) {
  for (const sizes of ["2+2+1", "2+2+2+1", "2+2+2+2+2"]) {
    test(`ordres proposés par la version ${commit}, ${sizes} : reconnus, même ajustés ; un ordre fait à la main ne l'est pas`, () => {
      const own = PROPOSALS.filter((proposal) => proposal.sizes === sizes && proposal.commits.includes(commit));
      assert.ok(own.length > 0);
      for (const { order } of own) {
        const teams = squad(sizes.split("+").map(Number));
        const fixtures = parse(order);
        assert.ok(isPastOrder(fixtures, teams), order);
        assert.ok(isPastOrder(fixtures.map((fixture, i) => ({ ...fixture, mode: ["off", "half1", "full"][i % 3] })), teams), "durées changées");
        const [first, second, third, ...others] = fixtures;
        assert.equal(isPastOrder([third, second, first, ...others], teams), false, `à la main : ${order}`);
      }
    });
  }
}

test("ordre d'une version précédente reconnu quel que soit le rang de saisie du club à une équipe", () => {
  const { order } = PROPOSALS.find(({ sizes, commits }) => sizes === "2+2+1" && commits.includes("b102c79"));
  const moved = { c0: "c0", c1: "c2", c2: "c1" };
  const fixtures = parse(order.replace(/c\d/g, (club) => moved[club]));
  assert.ok(isPastOrder(fixtures, squad([2, 1, 2])));
});
