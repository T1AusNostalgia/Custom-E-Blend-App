import assert from "node:assert/strict";
import test from "node:test";
import { calculateBlend, estimateOctane, litersToDisplay, usableCapacityL } from "./blendMath.ts";

test("E30 fill from a quarter tank of E10", () => {
  const r = calculateBlend({
    usableCapacityL: 60,
    reserveL: 5,
    levelMode: "percent",
    levelPercent: 25,
    currentVolumeL: 0,
    currentEthanolPct: 10,
    baseEthanolPct: 10,
    ethanolFuelPct: 85,
    targetEthanolPct: 30,
  });
  assert.equal(r.ok, true);
  assert.equal(r.reason, null);
  // current = 5 + 0.25*55 = 18.75, space = 41.25, Ve = 16
  assert.equal(r.currentVolumeL, 18.75);
  assert.equal(r.ethanolToAddL, 16);
  assert.equal(r.baseToAddL, 25.25);
  assert.equal(r.resultingEthanolPct, 30);
});

test("empty tank, zero reserve", () => {
  const r = calculateBlend({
    usableCapacityL: 50,
    reserveL: 0,
    levelMode: "percent",
    levelPercent: 0,
    currentVolumeL: 0,
    currentEthanolPct: 0,
    baseEthanolPct: 0,
    ethanolFuelPct: 85,
    targetEthanolPct: 30,
  });
  assert.equal(r.ok, true);
  assert.ok(Math.abs(r.ethanolToAddL + r.baseToAddL - 50) < 1e-6);
  assert.ok(Math.abs(r.resultingEthanolPct - 30) < 0.2);
});

test("already full and off-target is impossible", () => {
  const r = calculateBlend({
    usableCapacityL: 40,
    reserveL: 0,
    levelMode: "percent",
    levelPercent: 100,
    currentVolumeL: 0,
    currentEthanolPct: 10,
    baseEthanolPct: 10,
    ethanolFuelPct: 85,
    targetEthanolPct: 40,
  });
  assert.equal(r.ok, false);
  assert.equal(r.totalFillL, 0);
  assert.match(r.reason ?? "", /full/i);
});

test("tank too full to climb to the target", () => {
  const r = calculateBlend({
    usableCapacityL: 60,
    reserveL: 0,
    levelMode: "volume",
    levelPercent: 0,
    currentVolumeL: 55,
    currentEthanolPct: 10,
    baseEthanolPct: 10,
    ethanolFuelPct: 85,
    targetEthanolPct: 50,
  });
  assert.equal(r.ok, false);
  assert.ok(r.ethanolToAddL >= 0);
  assert.ok(r.baseToAddL >= 0);
});

test("calibration offset cannot make capacity negative", () => {
  assert.equal(usableCapacityL(10, -30), 0);
  assert.equal(usableCapacityL(60, 2), 62);
});

test("octane is a volume-weighted estimate and survives a zero tank", () => {
  const o = estimateOctane({
    currentVolumeL: 0,
    baseToAddL: 70,
    ethanolToAddL: 30,
    currentEthanolPct: 0,
    baseEthanolPct: 0,
    ethanolFuelPct: 100,
    baseOctane: 91,
    ethanolOctane: 105,
  });
  assert.equal(o, 95.2);
  assert.equal(
    estimateOctane({
      currentVolumeL: 0,
      baseToAddL: 0,
      ethanolToAddL: 0,
      currentEthanolPct: 0,
      baseEthanolPct: 10,
      ethanolFuelPct: 85,
      baseOctane: 91,
      ethanolOctane: 105,
    }),
    91,
  );
});

test("gallon display converts from litres", () => {
  const gal = litersToDisplay(3.785411784, "gal");
  assert.ok(Math.abs(gal - 1) < 1e-9);
});
