import assert from "node:assert/strict";
import test from "node:test";
import { translations } from "../i18n/translations.ts";
import {
  applyEcaBias,
  blendGuardrail,
  blendGuardrailInfo,
  buildBlendLadder,
  calculateBlend,
  calculateGaugeStop,
  calculateSplash,
  estimateOctane,
  ethanolFromSeparation,
  GAUGE_STOPS,
  litersToDisplay,
  REASON_TEXT,
  reasonKey,
  type ReasonCode,
  trimAlert,
  usableCapacityL,
} from "./blendMath.ts";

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

test("ECA bias is a clamped, estimate-only offset on the reading", () => {
  assert.equal(applyEcaBias(30, -2), 28);
  assert.equal(applyEcaBias(30, 2.55), 32.6); // one decimal
  assert.equal(applyEcaBias(99, 5), 100); // never above 100
  assert.equal(applyEcaBias(1, -5), 0); // never below 0
  assert.equal(applyEcaBias(Number.NaN, 3), 3); // junk reading counts as 0
  assert.equal(applyEcaBias(40, Number.NaN), 40); // junk bias counts as 0
});

test("trim reminder: large absolute trims and big LTFT shifts, nothing for normal readings", () => {
  assert.equal(trimAlert({ ltft: 2.5, stft: -4 }, { ltft: 1, stft: 0 }), null);
  assert.deepEqual(trimAlert({ ltft: -10, stft: 0 }), { kind: "high", name: "LTFT", value: -10 });
  assert.deepEqual(trimAlert({ ltft: 3, stft: 15 }), { kind: "high", name: "STFT", value: 15 });
  assert.equal(trimAlert({ ltft: 3, stft: 14.9 }), null);
  assert.deepEqual(trimAlert({ ltft: 6, stft: null }, { ltft: 1, stft: null }), { kind: "shift", from: 1, to: 6, delta: 5 });
  assert.equal(trimAlert({ ltft: 6, stft: null }, { ltft: 2, stft: null }), null); // moved 4 only
  assert.equal(trimAlert({ ltft: 6, stft: null }, { ltft: null, stft: 3 }), null); // nothing to compare with
  assert.equal(trimAlert({ ltft: null, stft: null }, { ltft: 0, stft: 0 }), null);
  assert.equal(trimAlert({ ltft: Number.NaN, stft: Number.NaN }), null);
});

test("splash never asks for more fuel than the room left in the tank", () => {
  // 19.5 L on board of 60 L => 40.5 L of room. 30 L of E85 already pumped; E30 needs far more base than fits.
  const r = calculateSplash({
    currentVolumeL: 19.5,
    currentEthanolPct: 10,
    baseEthanolPct: 10,
    ethanolFuelPct: 85,
    targetEthanolPct: 30,
    alreadyPumpedL: 30,
    alreadyKind: "ethanol",
    roomL: 40.5,
  });
  assert.equal(r.ok, false);
  assert.equal(r.overflow, true);
  assert.ok(r.ethanolToAddL + r.baseToAddL <= 40.5);
  // more pumped than fits at all: capped, flagged
  const over = calculateSplash({
    currentVolumeL: 50,
    currentEthanolPct: 10,
    baseEthanolPct: 10,
    ethanolFuelPct: 85,
    targetEthanolPct: 30,
    alreadyPumpedL: 25,
    alreadyKind: "base",
    roomL: 10,
  });
  assert.equal(over.overflow, true);
  assert.ok(over.ethanolToAddL + over.baseToAddL <= 10);
});

test("gauge stop fills only up to its level and stays inside that room", () => {
  const base = {
    usableCapacityL: 60,
    reserveL: 6,
    levelMode: "percent" as const,
    levelPercent: 25,
    currentVolumeL: 0,
    currentEthanolPct: 10,
    baseEthanolPct: 10,
    ethanolFuelPct: 85,
    targetEthanolPct: 30,
  };
  const g = calculateGaugeStop({ ...base, stopPercent: 75, mode: "fill" });
  assert.equal(g.ok, true);
  assert.equal(g.stopVolumeL, 46.5);
  assert.ok(g.ethanolToAddL + g.baseToAddL <= g.roomL);
  assert.equal(calculateGaugeStop({ ...base, levelPercent: 80, stopPercent: 50, mode: "fill" }).belowCurrent, true);
  assert.equal(calculateGaugeStop({ ...base, stopPercent: 100, mode: "fill", fromEmpty: true }).currentVolumeL, 6);
});

test("the quick fuel-level buttons (1/4, 1/2, 3/4, Full) give the same plan as entering that volume by hand", () => {
  assert.deepEqual([...GAUGE_STOPS], [25, 50, 75, 100]);
  const car = {
    usableCapacityL: 60,
    reserveL: 6,
    currentVolumeL: 0,
    currentEthanolPct: 10,
    baseEthanolPct: 10,
    ethanolFuelPct: 85,
    targetEthanolPct: 30,
  };
  let previous = -1;
  for (const stop of GAUGE_STOPS) {
    const viaButton = calculateBlend({ ...car, levelMode: "percent", levelPercent: stop });
    assert.ok(viaButton.currentVolumeL > previous); // a fuller gauge means more fuel on board
    previous = viaButton.currentVolumeL;
    assert.ok(viaButton.ethanolToAddL + viaButton.baseToAddL <= viaButton.spaceL); // never more than the room left
    const viaVolume = calculateBlend({ ...car, levelMode: "volume", currentVolumeL: viaButton.currentVolumeL, levelPercent: 0 });
    assert.equal(viaVolume.ethanolToAddL, viaButton.ethanolToAddL);
    assert.equal(viaVolume.baseToAddL, viaButton.baseToAddL);
  }
  const full = calculateBlend({ ...car, levelMode: "percent", levelPercent: 100 });
  assert.equal(full.totalFillL, 0); // "Full" means nothing to add
});

test("stop-at fill: the room to a gauge mark caps the fill and never overflows", () => {
  const car = {
    usableCapacityL: 60,
    reserveL: 6,
    levelMode: "percent" as const,
    levelPercent: 25, // 19.5 L on board
    currentVolumeL: 0,
    currentEthanolPct: 10,
    baseEthanolPct: 10,
    ethanolFuelPct: 85,
    targetEthanolPct: 30,
  };
  const stop = calculateGaugeStop({ ...car, stopPercent: 75, mode: "fill" });
  assert.equal(stop.belowCurrent, false);
  // what MixTab does: feed the stop's room to calculateBlend as the fill limit
  const viaLimit = calculateBlend({ ...car, fillLimitL: stop.roomL });
  assert.ok(viaLimit.ethanolToAddL + viaLimit.baseToAddL <= stop.roomL);
  assert.equal(viaLimit.ethanolToAddL, stop.ethanolToAddL);
  assert.equal(viaLimit.baseToAddL, stop.baseToAddL);
  assert.equal(viaLimit.ok, true);
  assert.ok(stop.roomL < calculateBlend({ ...car, fillLimitL: null }).spaceL); // less than filling to full
  // a mark at or below what is on board has nothing to add; the UI shows its own message for this
  const below = calculateGaugeStop({ ...car, stopPercent: 25, mode: "fill" });
  assert.equal(below.belowCurrent, true);
  assert.equal(below.roomL, 0);
  // custom volume larger than the room is clamped and flagged, never passed through
  const tooMuch = calculateBlend({ ...car, fillLimitL: 500 });
  assert.equal(tooMuch.overflow, true);
  assert.ok(tooMuch.ethanolToAddL + tooMuch.baseToAddL <= tooMuch.spaceL);
});

const ladderCar = {
  usableCapacityL: 60,
  reserveL: 6,
  levelMode: "percent" as const,
  levelPercent: 25, // 19.5 L on board
  currentVolumeL: 0,
  currentEthanolPct: 10,
  baseEthanolPct: 10,
  ethanolFuelPct: 85,
  targetEthanolPct: 30,
};

test("Custom volume means litres ADDED, not the target total in the tank", () => {
  const r = calculateBlend({ ...ladderCar, fillLimitL: 10 });
  assert.equal(r.currentVolumeL, 19.5);
  assert.equal(r.totalFillL, 10); // 10 L go in ...
  assert.equal(r.currentVolumeL + r.totalFillL, 29.5); // ... so the tank ends at 29.5 L, not 10 L
  assert.equal(r.ok, true);
});

test("gauge ladder: every row stays inside its room, rows grow with the mark, and marks below the level say so", () => {
  const rows = buildBlendLadder(ladderCar, { kind: "gauge" });
  assert.equal(rows.length, 5); // 1/3, 1/2, 2/3, 3/4, Full
  let previous = 0;
  for (const row of rows) {
    assert.equal(row.belowCurrent, false);
    assert.ok(row.ethanolToAddL + row.baseToAddL <= row.addL + 1e-9);
    assert.ok(row.addL > previous); // a higher mark adds more
    previous = row.addL;
    assert.ok(row.currentVolumeL + row.addL <= 60 + 1e-9); // never past the tank
  }
  assert.equal(rows[4].addL, 40.5); // Full = all the room
  assert.equal(rows[0].addL, 4.5); // 1/3 gauge = 24 L, from 19.5 L
  // a fuller tank: the low marks have nothing to add
  const fuller = buildBlendLadder({ ...ladderCar, levelPercent: 60 }, { kind: "gauge" });
  assert.deepEqual(fuller.map((r) => r.belowCurrent), [true, true, false, false, false]);
  assert.ok(fuller.filter((r) => r.belowCurrent).every((r) => r.addL === 0));
});

test("volume ladder: steps add exactly that much until they no longer fit, then clamp and flag", () => {
  const rows = buildBlendLadder(ladderCar, { kind: "volume", stepsL: [5, 10, 15, 100, 0, Number.NaN] });
  assert.equal(rows.length, 4); // zero and NaN steps are dropped
  assert.deepEqual(rows.slice(0, 3).map((r) => r.addL), [5, 10, 15]);
  assert.ok(rows.slice(0, 3).every((r) => !r.overflow));
  // +5 L is too little to reach E30 even with pure E85 (best case 25.3%): flagged unreachable, closest E% shown
  assert.equal(rows[0].unreachable, true);
  assert.equal(rows[0].ok, false);
  assert.equal(rows[0].baseToAddL, 0);
  assert.ok(Math.abs(rows[0].resultingEthanolPct - 25.306) < 0.01);
  assert.ok(rows[1].ok && rows[2].ok); // +10 L and +15 L can hit the target
  assert.equal(rows[3].overflow, true); // 100 L does not fit in 40.5 L of room
  assert.ok(rows[3].addL <= 40.5);
});

test("applying a ladder row as a custom volume reproduces that row", () => {
  for (const mode of [{ kind: "gauge" } as const, { kind: "volume", stepsL: [5, 10, 15] } as const]) {
    for (const row of buildBlendLadder(ladderCar, mode)) {
      if (row.belowCurrent || row.overflow) continue;
      const applied = calculateBlend({ ...ladderCar, fillLimitL: row.addL });
      assert.equal(applied.ethanolToAddL, row.ethanolToAddL, row.key);
      assert.equal(applied.baseToAddL, row.baseToAddL, row.key);
      assert.equal(applied.resultingEthanolPct, row.resultingEthanolPct, row.key);
    }
  }
});

const LOCALES = Object.keys(translations) as (keyof typeof translations)[];
const copy = (locale: keyof typeof translations) => translations[locale] as Record<string, string>;
const fill = (template: string, vars: Record<string, string | number>) => template.replace(/\{(\w+)\}/g, (m, k: string) => (k in vars ? String(vars[k]) : m));
const placeholders = (text: string) => (text.match(/\{\w+\}/g) ?? []).sort().join(",");

test("solver reasons: every result carries a code that matches its English text, and every code is reachable", () => {
  let seed = 7;
  const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);
  const pick = <T,>(a: T[]) => a[Math.floor(rnd() * a.length)];
  const seen = new Set<ReasonCode>();
  for (let i = 0; i < 3000; i++) {
    const pct = () => pick([0, 10, 30, 50, 85, Math.round(rnd() * 100)]);
    const base = {
      usableCapacityL: pick([0, 40, 60]),
      reserveL: pick([0, 6]),
      levelMode: pick(["percent", "volume"] as const),
      levelPercent: pick([0, 25, 100, Math.round(rnd() * 100)]),
      currentVolumeL: pick([0, 20, 70]),
      currentEthanolPct: pct(),
      baseEthanolPct: pct(),
      ethanolFuelPct: pct(),
      targetEthanolPct: pct(),
    };
    const results = [
      calculateBlend({ ...base, fillLimitL: pick([null, 1, 500]) }),
      calculateSplash({
        currentVolumeL: pick([0, 20]),
        currentEthanolPct: base.currentEthanolPct,
        baseEthanolPct: base.baseEthanolPct,
        ethanolFuelPct: base.ethanolFuelPct,
        targetEthanolPct: base.targetEthanolPct,
        alreadyPumpedL: pick([0, 5, 90]),
        alreadyKind: pick(["ethanol", "base"] as const),
        roomL: pick([null, 10, 40]),
      }),
      calculateGaugeStop({ ...base, stopPercent: pick([25, 75, 100]), mode: pick(["fill", "splash"] as const) }),
    ];
    for (const r of results) {
      assert.equal(r.reason === null, r.reasonCode === null); // a code exactly when there is a reason
      if (r.reasonCode) {
        assert.equal(r.reason, REASON_TEXT[r.reasonCode]);
        seen.add(r.reasonCode);
      }
    }
  }
  assert.deepEqual([...seen].sort(), (Object.keys(REASON_TEXT) as ReasonCode[]).sort()); // no dead or missing codes
});

test("every reason code is translated in all 8 locales, and the English locale text is the solver's own sentence", () => {
  assert.equal(reasonKey("tankFull"), "reasonTankFull");
  for (const code of Object.keys(REASON_TEXT) as ReasonCode[]) {
    assert.equal(copy("en")[reasonKey(code)], REASON_TEXT[code], `en ${code}`);
    for (const locale of LOCALES) assert.ok(copy(locale)[reasonKey(code)]?.trim().length > 0, `${locale} ${code}`);
  }
});

test("guardrail: same English text as before, now also available as data, and translated with the same numbers", () => {
  assert.equal(blendGuardrail(25, 20, 30, 25), null);
  const dilution = blendGuardrail(40, 20, 30, 50);
  assert.equal(dilution, "Residual ethanol will not dilute into the safe window (E20–E30) in one fill. Plan another fill after you burn some of this tank.");
  assert.deepEqual(blendGuardrailInfo(40, 20, 30, 50), { code: "guardDilution", lo: 20, hi: 30, resultE: 40 });
  const outside = blendGuardrail(35.04, 20, 30, 25);
  assert.equal(outside, "Resulting E35.0 is outside this tune's safe window (E20–E30).");
  assert.equal(blendGuardrailInfo(35.04, 30, 20, 25)?.lo, 20); // min / max given the wrong way round still works
  // the English locale text reproduces the fallback exactly; every locale keeps the same placeholders
  assert.equal(fill(copy("en").guardDilution, { lo: 20, hi: 30 }), dilution);
  assert.equal(fill(copy("en").guardOutside, { v: "35.0", lo: 20, hi: 30 }), outside);
  for (const key of ["guardDilution", "guardOutside"]) {
    for (const locale of LOCALES) assert.equal(placeholders(copy(locale)[key]), placeholders(copy("en")[key]), `${locale} ${key}`);
  }
});

test("ethanol test kit: structured result, and the English locale text rebuilds the old note", () => {
  const ok = ethanolFromSeparation(100, 100, 30);
  assert.equal(ok.noteCode, "testerResult");
  assert.equal(ok.waterShort, false);
  assert.equal(ok.note, fill(copy("en").testerResult, { pct: ok.ethanolPct.toFixed(1) }));
  const short = ethanolFromSeparation(100, 10, 30); // 70 mL of ethanol left the fuel but only 10 mL of water
  assert.equal(short.waterShort, true);
  assert.equal(short.note, `${fill(copy("en").testerResult, { pct: short.ethanolPct.toFixed(1) })} ${copy("en").testerWaterShort}`);
  assert.equal(ethanolFromSeparation(0, 10, 0).noteCode, "testerNoSample");
  assert.equal(ethanolFromSeparation(0, 10, 0).note, copy("en").testerNoSample);
  assert.equal(ethanolFromSeparation(10, 10, 50).noteCode, "testerLayerTooLarge");
  assert.equal(ethanolFromSeparation(10, 10, 50).note, copy("en").testerLayerTooLarge);
  for (const locale of LOCALES) assert.equal(placeholders(copy(locale).testerResult), "{pct}");
});

test("share-text keys keep identical placeholders in every locale", () => {
  const keys = ["shareLinePump", "shareLineResult", "shareLineCost", "shareLineStation", "shareLineStationPump"];
  for (const key of keys) {
    for (const locale of LOCALES) assert.equal(placeholders(copy(locale)[key]), placeholders(copy("en")[key]), `${locale} ${key}`);
  }
  // the English lines still read exactly like the old hard-coded share text
  assert.equal(fill(copy("en").shareLinePump, { eth: "12.40 L", ethE: 85, base: "14.60 L", baseE: 10 }), "Pump 12.40 L ethanol (E85) + 14.60 L base (E10)");
  assert.equal(fill(copy("en").shareLineResult, { result: "30.0", octane: "98.0", scale: "RON" }), "Result E30.0 · est 98.0 RON (approx)");
  assert.equal(fill(copy("en").shareLineCost, { cost: "45.20" }), "Est. cost 45.20");
});
