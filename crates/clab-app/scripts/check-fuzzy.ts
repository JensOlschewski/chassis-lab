// Run: node crates/clab-app/scripts/check-fuzzy.ts
import assert from "node:assert/strict";
import { fuzzy } from "../src/fuzzy.ts";

const names = [
  "sol.time",
  ...Array.from({ length: 60 }, (_, i) => `sol.joints.J${i}.i.reaction.force`),
  "sol.drives.force_torque.ForceLeftWheelpatch.linear.y",
  "sol.bodies.Wheelpatch.velocity.linear",
];

const rank = (query: string) =>
  names
    .flatMap((name) => {
      const found = fuzzy(query, name);
      return found ? [{ name, score: found.score }] : [];
    })
    .sort((a, b) => b.score - a.score)
    .map((m) => m.name);

assert.equal(rank("time")[0], "sol.time");
assert.ok(rank("Force").includes(names[61]));
assert.ok(rank("Wheelpatch").includes(names[62]));
assert.equal(rank("force wheelpatch")[0], names[61]);
assert.equal(rank("wheelpatch FORCE")[0], names[61]);
assert.ok(rank("flwp lin y").includes(names[61]));
assert.deepEqual(rank("force qq"), []);
assert.equal(rank("sol.time")[0], "sol.time");
// Matched positions are marked for the bold letters.
assert.deepEqual(fuzzy("force wheel", "ForceWheel")!.at, [...Array(10).keys()]);
console.log("check-fuzzy ok");
