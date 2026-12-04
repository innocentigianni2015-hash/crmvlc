import assert from "node:assert/strict";
import test from "node:test";
import { canaryDateKey, deliveredToday } from "../app/distributor-delivery-visibility.js";

test("uses the Canary Islands calendar day", () => {
  assert.equal(canaryDateKey("2026-12-04T00:30:00.000Z"), "2026-12-04");
  assert.equal(canaryDateKey("2026-07-04T00:30:00.000Z"), "2026-07-04");
});

test("shows every delivery completed today, newest first", () => {
  const deliveries = [
    { id: "old", status: "delivered", completed_at: "2026-12-03T18:00:00.000Z" },
    { id: "open", status: "assigned", created_at: "2026-12-04T08:30:00.000Z" },
    { id: "first", status: "delivered", completed_at: "2026-12-04T08:15:00.000Z" },
    { id: "second", status: "delivered", completed_at: "2026-12-04T10:45:00.000Z" },
  ];
  assert.deepEqual(deliveredToday(deliveries, new Date("2026-12-04T12:00:00.000Z")).map((item) => item.id), ["second", "first"]);
});

test("does not hide deliveries after the sixth result", () => {
  const deliveries = Array.from({ length: 12 }, (_, index) => ({
    id: `delivery-${index}`,
    status: "delivered",
    completed_at: `2026-12-04T${String(index + 1).padStart(2, "0")}:00:00.000Z`,
  }));
  assert.equal(deliveredToday(deliveries, new Date("2026-12-04T14:00:00.000Z")).length, 12);
});
