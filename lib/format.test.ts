import { test } from "node:test";
import assert from "node:assert/strict";
import { localDay, thisMonth } from "./format.ts";
import { today } from "./life.ts";

test("dia e mês de Brasília viram às 03:00 UTC, com Date, ISO ou relógio atual", (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: new Date("2026-11-01T02:59:59.999Z") });
  for (const [iso, day] of [
    ["2026-11-01T02:59:59.999Z", "2026-10-31"],
    ["2026-11-01T03:00:00.000Z", "2026-11-01"],
  ]) {
    t.mock.timers.setTime(Date.parse(iso));
    assert.equal(localDay(iso), day);
    assert.equal(localDay(new Date(iso)), day);
    assert.equal(localDay(), day);
    assert.equal(today(), day);
    assert.equal(thisMonth(), day.slice(0, 7));
  }
});
