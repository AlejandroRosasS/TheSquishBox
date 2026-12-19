// Pruebas de días de entrega (semana, franjas, hora de corte, días por zona): npm test
import assert from "node:assert/strict";
import { test } from "node:test";
import { daysLabel, scheduleOf, slotLabel, timeLabel, weekdayOf } from "../src/lib/schedule.ts";
import { blockedDaysOf, countFrom, dayOptions, firstOpenDay } from "../src/lib/blockedDays.ts";
import { parseZoneDays, zoneDaysFrom } from "../src/lib/delivery.ts";

const sched = (schedule: unknown) => scheduleOf({ checkout: { schedule } } as never);

test("sin nada guardado: todos los días, sin franjas ni hora de corte", () => {
  const s = sched(undefined);
  assert.equal(s.delivery.days.every(Boolean), true);
  assert.deepEqual(s.delivery.slots, []);
  assert.equal(s.cutoff, "");
});

test("normaliza franjas: descarta las malas, ordena y deja máximo 6", () => {
  const s = sched({ delivery: { on: true, days: [true, true, true, true, true, true, false], slots: [{ from: "15:00", to: "18:00" }, { from: "10:00", to: "13:00" }, { from: "18:00", to: "12:00" }, { from: "x", to: "y" }] }, cutoff: "25:00" });
  assert.deepEqual(s.delivery.slots.map(slotLabel), ["10 a. m. – 1 p. m.", "3 p. m. – 6 p. m."]);
  assert.equal(s.cutoff, "");
  assert.equal(daysLabel(s.delivery.days), "Lun a sáb");
  assert.equal(timeLabel("12:30"), "12:30 p. m.");
});

test("semana empieza el lunes", () => {
  assert.equal(weekdayOf("2026-12-21"), 0); // lunes
  assert.equal(weekdayOf("2026-12-27"), 6); // domingo
});

test("hora de corte: pasada, cuenta desde mañana", () => {
  assert.equal(countFrom("2026-12-21", "14:00", "13:00"), "2026-12-22");
  assert.equal(countFrom("2026-12-21", "12:59", "13:00"), "2026-12-21");
  assert.equal(countFrom("2026-12-21", "23:00", ""), "2026-12-21");
});

test("días apagados y días libres no se pueden elegir", () => {
  const s = sched({ delivery: { days: [true, true, true, true, true, true, false] } });
  const blocked = blockedDaysOf({ checkout: { blockedDays: [{ id: "a", from: "2026-12-25", to: "2026-12-25", kind: "closed", note: "Navidad" }, { id: "b", from: "2026-12-26", to: "2026-12-26", kind: "noDelivery", note: "" }] } } as never);
  const opts = dayOptions("2026-12-24", 4, "delivery", s, blocked);
  assert.deepEqual(opts.map((o) => o.ok), [true, false, false, false]); // jue ok, vie Navidad, sáb sin delivery, dom apagado
  assert.equal(opts[1].reason, "Cerrado");
  assert.equal(opts[1].why, "Navidad");
  assert.equal(firstOpenDay("2026-12-25", "delivery", s, blocked), "2026-12-28");
  // El recojo sí va el sábado (sin delivery solamente)
  assert.equal(firstOpenDay("2026-12-26", "pickup", s, blocked), "2026-12-26");
});

test("días de entrega por zona", () => {
  assert.deepEqual(parseZoneDays("3 a 5"), { min: 3, max: 5 });
  assert.deepEqual(parseZoneDays("2"), { min: 2, max: 2 });
  assert.equal(parseZoneDays(""), null);
  const map = zoneDaysFrom([{ name: "Provincias", on: true, days: "3-5" }, { name: "Miraflores", on: true, days: "" }, { name: "Apagada", on: false, days: "2" }] as never);
  assert.deepEqual(map, { Provincias: { min: 3, max: 5 } });
});
