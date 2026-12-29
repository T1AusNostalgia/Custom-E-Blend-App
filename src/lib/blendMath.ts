/**
 * Pure ethanol-blend math. Volumes are litres. Ethanol figures are percents
 * (0–100), never fractions, at the public boundary. No I/O.
 *
 * Tank model
 * ----------
 * usableCapacityL is the volume from a truly empty tank to the filler neck
 * AFTER the calibration offset has been applied by the caller
 * (stated capacity + offset, clamped ≥ 0).
 *
 * reserveL is fuel that is still in the tank when the gauge reads 0%.
 * Percent mode: current = reserve + (pct/100) * (usable − reserve).
 * Volume mode: the caller already knows the litres on board; reserve is not
 * added a second time.
 */

export const LITERS_PER_US_GALLON = 3.785411784;
/** UK / Imperial gallon. */
export const LITERS_PER_UK_GALLON = 4.54609;
/** Rough rule the app labels as an approximation: RON ≈ AKI × this factor. */
export const RON_PER_AKI = 1.045;

export type VolumeUnit = "L" | "usgal" | "ukgal";
export type OctaneScale = "AKI" | "RON";

export function normalizeUnit(unit: string): VolumeUnit {
  if (unit === "gal" || unit === "usgal") return "usgal";
  if (unit === "ukgal") return "ukgal";
  return "L";
}

export function unitShort(unit: string): string {
  const u = normalizeUnit(unit);
  if (u === "usgal") return "US gal";
  if (u === "ukgal") return "UK gal";
  return "L";
}

function litersPer(unit: string): number {
  const u = normalizeUnit(unit);
  if (u === "usgal") return LITERS_PER_US_GALLON;
  if (u === "ukgal") return LITERS_PER_UK_GALLON;
  return 1;
}

/** Resulting ethanol within this many percentage points counts as "on target". */
const TARGET_TOLERANCE_PCT = 0.2;

export type LevelMode = "percent" | "volume";

export type BlendInput = {
  usableCapacityL: number;
  reserveL: number;
  levelMode: LevelMode;
  /** 0–100. Used only when levelMode is "percent". */
  levelPercent: number;
  /** Absolute litres currently in the tank. Used only when levelMode is "volume". */
  currentVolumeL: number;
  currentEthanolPct: number;
  baseEthanolPct: number;
  ethanolFuelPct: number;
  /** 0–100 ethanol content the fill is trying to land on. */
  targetEthanolPct: number;
  /** If set, add this many litres instead of filling to the neck. */
  fillLimitL?: number | null;
};

/**
 * Why a blend / splash / gauge result is not ok. The UI translates by code (translations key `reason<Code>`);
 * `reason` keeps the English sentence as the fallback and for tests.
 */
export type ReasonCode =
  | "partialTooLarge"
  | "volumeOverCapacity"
  | "capacityZero"
  | "tankFull"
  | "samePumps"
  | "targetOutOfRange"
  | "cannotHitCurrent"
  | "cannotHitPumps"
  | "enterTankOrPumped"
  | "pumpedTooMuch"
  | "needsMoreThanFits"
  | "baseMatchesTarget"
  | "moreBaseNoHelp"
  | "ethMatchesTarget"
  | "moreEthNoHelp"
  | "gaugeAtOrAbove";

/** Translation key for a reason code, e.g. "tankFull" -> "reasonTankFull". A missing key fails type-checking. */
export type ReasonKey = `reason${Capitalize<ReasonCode>}`;
export const reasonKey = (code: ReasonCode): ReasonKey => `reason${code.charAt(0).toUpperCase()}${code.slice(1)}` as ReasonKey;

export const REASON_TEXT: Record<ReasonCode, string> = {
  partialTooLarge: "That partial fill is larger than the space left in the tank.",
  volumeOverCapacity: "The volume you entered is more than the tank can hold. It was capped at the usable capacity.",
  capacityZero: "Tank capacity is zero. Set a usable tank size on the vehicle.",
  tankFull: "Tank is already full, so the blend cannot change. Use some fuel or lower the current level.",
  samePumps: "Base fuel and ethanol fuel have the same ethanol content, so the target cannot be reached.",
  targetOutOfRange:
    "Target is outside the range you can reach with the fuel already in the tank. The tank is too full, or both pumps sit on the wrong side of the target.",
  cannotHitCurrent: "This fill cannot hit the target exactly with the current tank level and pump ethanol.",
  cannotHitPumps: "This fill cannot hit the target exactly with these pump ethanol contents.",
  enterTankOrPumped: "Enter what is already in the tank or what you already pumped.",
  pumpedTooMuch: "You already pumped more than fits in the tank. The amounts shown are capped at the room that is left.",
  needsMoreThanFits: "Reaching the target needs more fuel than fits in the tank. The amounts shown are the most that fits.",
  baseMatchesTarget: "Base fuel matches the target ethanol, so more of it cannot correct the blend.",
  moreBaseNoHelp: "More base fuel cannot bring this mix to the target. The ethanol already pumped is on the wrong side of the target.",
  ethMatchesTarget: "Ethanol fuel matches the target, so more of it cannot correct the blend.",
  moreEthNoHelp: "More ethanol cannot bring this mix to the target.",
  gaugeAtOrAbove: "The tank is already at or above this gauge level.",
};
const reasonText = (code: ReasonCode | null): string | null => (code ? REASON_TEXT[code] : null);

export type BlendResult = {
  /** True when the clamped fill lands on the target within tolerance. */
  ok: boolean;
  /** Human-readable reason when ok is false. Null when the blend is achievable. */
  reason: string | null;
  /** Same reason as a code, for translating. Null exactly when `reason` is null. */
  reasonCode: ReasonCode | null;
  usableCapacityL: number;
  currentVolumeL: number;
  spaceL: number;
  baseToAddL: number;
  ethanolToAddL: number;
  totalFillL: number;
  resultingEthanolPct: number;
  /** A requested amount (partial fill, level above capacity) did not fit and was clamped to the room that exists. */
  overflow: boolean;
  /** The target ethanol % cannot be reached with what fits. */
  unreachable: boolean;
};

export type OctaneInput = {
  currentVolumeL: number;
  baseToAddL: number;
  ethanolToAddL: number;
  currentEthanolPct: number;
  baseEthanolPct: number;
  ethanolFuelPct: number;
  baseOctane: number;
  ethanolOctane: number;
};

function clamp(n: number, min: number, max: number): number {
  if (!Number.isFinite(n)) return min;
  return Math.min(max, Math.max(min, n));
}

function nonNeg(n: number): number {
  if (!Number.isFinite(n) || n < 0) return 0;
  return n;
}

function round3(n: number): number {
  return Math.round(n * 1000) / 1000;
}

/** Round DOWN to 0.001 (tiny epsilon so 4.9999999999 reads as 5.000). Used wherever a value must not exceed a limit. */
function floor3(n: number): number {
  return Math.floor(n * 1000 + 1e-9) / 1000;
}

/**
 * Rounds a pump pair to 0.001 and guarantees eth + base <= room.
 * Ethanol keeps its rounded value; base gives way by at most a few thousandths of a litre.
 */
function fitPair(ethAdd: number, baseAdd: number, room: number): { eth: number; base: number } {
  const roomL = nonNeg(room);
  const eth = Math.min(round3(nonNeg(ethAdd)), floor3(roomL));
  const base = Math.min(round3(nonNeg(baseAdd)), floor3(Math.max(0, roomL - eth)));
  return { eth, base };
}

/** Percent 0–100 → fraction 0–1. */
function frac(pct: number): number {
  return clamp(pct, 0, 100) / 100;
}

export function litersToDisplay(liters: number, unit: string): number {
  return nonNeg(liters) / litersPer(unit);
}

export function displayToLiters(value: number, unit: string): number {
  return nonNeg(value) * litersPer(unit);
}

export function formatVolume(liters: number, unit: string, digits = 2): string {
  return `${litersToDisplay(liters, unit).toFixed(digits)} ${unitShort(unit)}`;
}

/** Convert a stored octane number. Identity when the scale does not change. */
export function convertOctane(value: number, from: OctaneScale, to: OctaneScale): number {
  if (!Number.isFinite(value) || from === to) return round3(Number.isFinite(value) ? value : 0);
  const next = from === "AKI" ? value * RON_PER_AKI : value / RON_PER_AKI;
  return round3(next);
}

export function convertPricePerLiter(pricePerLiter: number, unit: string): number {
  return nonNeg(pricePerLiter) * litersPer(unit);
}

export function pricePerLiterFromDisplay(displayPrice: number, unit: string): number {
  const per = litersPer(unit);
  if (per <= 0) return 0;
  return nonNeg(displayPrice) / per;
}

/**
 * Solve the two-fuel fill that reaches `targetEthanolPct` when the tank is
 * brought up to usable capacity (or by `fillLimitL`, whichever is smaller).
 *
 * Let C be usable capacity, V current volume, S = C − V.
 * Vb + Ve = S
 * (V·Ce + Vb·Eb + Ve·Ee) / C = T
 * ⇒ Ve = (T·C − V·Ce − S·Eb) / (Ee − Eb)
 *
 * Ve is clamped to [0, S]. If the clamp moves the result off the target, the
 * blend is reported impossible (tank too full, already past the target and the
 * pumps cannot pull it back, identical pump ethanol, etc.).
 *
 * Invariant: ethanolToAddL + baseToAddL never exceeds the room left in the tank,
 * and resultingEthanolPct is computed from the rounded amounts that are returned.
 */
export function calculateBlend(input: BlendInput): BlendResult {
  const usable = nonNeg(input.usableCapacityL);
  const reserve = clamp(nonNeg(input.reserveL), 0, usable);
  const aboveReserve = Math.max(0, usable - reserve);

  let current: number;
  let overCapacity = false;
  if (input.levelMode === "volume") {
    const raw = nonNeg(input.currentVolumeL);
    overCapacity = raw > usable + 1e-6;
    current = clamp(raw, 0, usable);
  } else {
    const pct = clamp(input.levelPercent, 0, 100) / 100;
    current = reserve + pct * aboveReserve;
  }
  current = clamp(current, 0, usable);

  const spaceToNeck = Math.max(0, usable - current);
  let space = spaceToNeck;
  let limitCode: ReasonCode | null = null;
  if (input.fillLimitL != null && Number.isFinite(input.fillLimitL)) {
    const wanted = nonNeg(input.fillLimitL);
    if (wanted > spaceToNeck + 1e-6) {
      limitCode = "partialTooLarge";
      space = spaceToNeck;
    } else {
      space = Math.min(wanted, spaceToNeck);
    }
  }
  const overflow = overCapacity || limitCode !== null;
  const ce = frac(input.currentEthanolPct);
  const eb = frac(input.baseEthanolPct);
  const ee = frac(input.ethanolFuelPct);
  const target = frac(input.targetEthanolPct);

  const empty: BlendResult = {
    ok: false,
    reason: REASON_TEXT.capacityZero,
    reasonCode: "capacityZero",
    usableCapacityL: round3(usable),
    currentVolumeL: round3(current),
    spaceL: 0,
    baseToAddL: 0,
    ethanolToAddL: 0,
    totalFillL: 0,
    resultingEthanolPct: round3(ce * 100),
    overflow: false,
    unreachable: true,
  };
  if (usable <= 0) return empty;

  const ethanolOf = (baseAdd: number, ethAdd: number): number => {
    const total = current + baseAdd + ethAdd;
    if (total <= 0) return 0;
    const ethanol = current * ce + baseAdd * eb + ethAdd * ee;
    return clamp((ethanol / total) * 100, 0, 100);
  };

  // Nothing to add — the tank is already full.
  if (space <= 1e-6) {
    const resulting = ethanolOf(0, 0);
    const hit = Math.abs(resulting - target * 100) <= TARGET_TOLERANCE_PCT;
    const fullCode: ReasonCode | null = overCapacity ? "volumeOverCapacity" : hit ? null : "tankFull";
    return {
      ok: hit && !overCapacity,
      reason: reasonText(fullCode),
      reasonCode: fullCode,
      usableCapacityL: round3(usable),
      currentVolumeL: round3(current),
      spaceL: 0,
      baseToAddL: 0,
      ethanolToAddL: 0,
      totalFillL: 0,
      resultingEthanolPct: round3(resulting),
      overflow,
      unreachable: !hit,
    };
  }

  let ethAdd: number;
  if (Math.abs(ee - eb) < 1e-9) {
    // Both pumps are the same ethanol content. Only one resulting mix exists.
    ethAdd = 0;
  } else {
    const numerator = target * (current + space) - current * ce - space * eb;
    ethAdd = numerator / (ee - eb);
  }

  if (!Number.isFinite(ethAdd)) ethAdd = 0;
  ethAdd = clamp(ethAdd, 0, space);
  const { eth, base } = fitPair(ethAdd, Math.max(0, space - ethAdd), space);
  const resulting = ethanolOf(base, eth);
  const hit = Math.abs(resulting - target * 100) <= TARGET_TOLERANCE_PCT;

  let missCode: ReasonCode | null = null;
  if (!hit) {
    if (current <= 1e-6 && Math.abs(ee - eb) < 1e-9) {
      missCode = "samePumps";
    } else if (space < usable && current > 0) {
      const allBase = ethanolOf(space, 0);
      const allEth = ethanolOf(0, space);
      const lo = Math.min(allBase, allEth, ce * 100);
      const hi = Math.max(allBase, allEth, ce * 100);
      if (target * 100 < lo - TARGET_TOLERANCE_PCT || target * 100 > hi + TARGET_TOLERANCE_PCT) {
        missCode = "targetOutOfRange";
      } else {
        missCode = "cannotHitCurrent";
      }
    } else {
      missCode = "cannotHitPumps";
    }
  }

  const achieved = hit && !limitCode && !overCapacity;
  const finalCode: ReasonCode | null = achieved ? null : overCapacity ? "volumeOverCapacity" : (missCode ?? limitCode);
  return {
    ok: achieved,
    reason: reasonText(finalCode),
    reasonCode: finalCode,
    usableCapacityL: round3(usable),
    currentVolumeL: round3(current),
    spaceL: floor3(spaceToNeck),
    baseToAddL: base,
    ethanolToAddL: eth,
    totalFillL: round3(base + eth),
    resultingEthanolPct: round3(resulting),
    overflow,
    unreachable: !hit,
  };
}

export type SplashInput = {
  currentVolumeL: number;
  currentEthanolPct: number;
  baseEthanolPct: number;
  ethanolFuelPct: number;
  targetEthanolPct: number;
  /** Litres already pumped this stop. */
  alreadyPumpedL: number;
  alreadyKind: "ethanol" | "base";
  /**
   * Room left in the tank (usable capacity − current volume). When given, already-pumped + added fuel
   * is clamped to it, so the result can never overflow the tank. Omit for the old unbounded behaviour.
   */
  roomL?: number | null;
};

export type SplashResult = {
  ok: boolean;
  reason: string | null;
  reasonCode: ReasonCode | null;
  /** Totals for this stop, including what was already pumped. */
  baseToAddL: number;
  ethanolToAddL: number;
  resultingEthanolPct: number;
  /** What was entered or needed does not fit in the room; amounts are clamped to what does. */
  overflow: boolean;
  /** No amount of the other pump reaches the target. */
  unreachable: boolean;
};

/**
 * One pump is already in the tank from this stop. Solve the other pump so the
 * combined tank hits the target. Does not try to fill to the neck.
 *
 * With `roomL`, ethanolToAddL + baseToAddL <= roomL always holds. If the exact answer
 * needs more than fits, the most that fits is returned with overflow = true and ok = false.
 */
export function calculateSplash(input: SplashInput): SplashResult {
  const current = nonNeg(input.currentVolumeL);
  const room = input.roomL == null || !Number.isFinite(input.roomL) ? Infinity : nonNeg(input.roomL);
  const pumpedRaw = nonNeg(input.alreadyPumpedL);
  const pumped = Math.min(pumpedRaw, room);
  const pumpedOverflow = pumpedRaw > room + 1e-6;
  const maxAdd = Math.max(0, room - pumped);
  const ce = frac(input.currentEthanolPct);
  const eb = frac(input.baseEthanolPct);
  const ee = frac(input.ethanolFuelPct);
  const t = frac(input.targetEthanolPct);
  const knownEth = input.alreadyKind === "ethanol" ? pumped : 0;
  const knownBase = input.alreadyKind === "base" ? pumped : 0;
  const v = current + pumped;

  const finish = (
    baseAdd: number,
    ethAdd: number,
    ok: boolean,
    code: ReasonCode | null,
    flags: { overflow?: boolean; unreachable?: boolean } = {},
  ): SplashResult => {
    const { eth, base } = fitPair(knownEth + ethAdd, knownBase + baseAdd, room);
    const total = current + base + eth;
    const ethanol = current * ce + base * eb + eth * ee;
    const pct = total <= 0 ? 0 : clamp((ethanol / total) * 100, 0, 100);
    return {
      ok,
      reason: reasonText(code),
      reasonCode: code,
      baseToAddL: base,
      ethanolToAddL: eth,
      resultingEthanolPct: round3(pct),
      overflow: flags.overflow === true,
      unreachable: flags.unreachable === true,
    };
  };

  if (pumpedRaw <= 0 && current <= 0) {
    return finish(0, 0, false, "enterTankOrPumped", { unreachable: true });
  }
  if (pumpedOverflow) {
    return finish(0, 0, false, "pumpedTooMuch", { overflow: true });
  }

  if (input.alreadyKind === "ethanol") {
    const denom = eb - t;
    if (Math.abs(denom) < 1e-9) {
      const pct = v <= 0 ? 0 : ((current * ce + pumped * ee) / v) * 100;
      const ok = Math.abs(pct - t * 100) <= TARGET_TOLERANCE_PCT;
      return finish(0, 0, ok, ok ? null : "baseMatchesTarget", { unreachable: !ok });
    }
    const vb = (t * v - current * ce - pumped * ee) / denom;
    if (!Number.isFinite(vb) || vb < -1e-6) {
      return finish(0, 0, false, "moreBaseNoHelp", { unreachable: true });
    }
    if (vb > maxAdd + 1e-9) return finish(maxAdd, 0, false, "needsMoreThanFits", { overflow: true });
    return finish(Math.max(0, vb), 0, true, null);
  }

  const denom = ee - t;
  if (Math.abs(denom) < 1e-9) {
    const pct = v <= 0 ? 0 : ((current * ce + pumped * eb) / v) * 100;
    const ok = Math.abs(pct - t * 100) <= TARGET_TOLERANCE_PCT;
    return finish(0, 0, ok, ok ? null : "ethMatchesTarget", { unreachable: !ok });
  }
  const ve = (t * v - current * ce - pumped * eb) / denom;
  if (!Number.isFinite(ve) || ve < -1e-6) {
    return finish(0, 0, false, "moreEthNoHelp", { unreachable: true });
  }
  if (ve > maxAdd + 1e-9) return finish(0, maxAdd, false, "needsMoreThanFits", { overflow: true });
  return finish(0, Math.max(0, ve), true, null);
}

/** Gauge marks on the ladder: the in-between steps the quick buttons lack (1/3, 2/3) plus 1/2, 3/4 and Full. */
export const LADDER_GAUGE_STOPS = [100 / 3, 50, 200 / 3, 75, 100] as const;

export type LadderRow = {
  key: string;
  /** Gauge mark this row fills up to (gauge ladder), else null. */
  stop: number | null;
  /** Litres this row adds (volume ladder), else null. */
  stepL: number | null;
  ok: boolean;
  /** The mark is at or below what is already on board: nothing to add. */
  belowCurrent: boolean;
  /** The step is more than the room left; amounts are clamped to what fits. */
  overflow: boolean;
  /** The target E% cannot be reached at this step (the E% shown is the closest). */
  unreachable: boolean;
  currentVolumeL: number;
  addL: number;
  ethanolToAddL: number;
  baseToAddL: number;
  resultingEthanolPct: number;
};

export type LadderMode = { kind: "gauge" } | { kind: "volume"; stepsL: readonly number[] };

/**
 * E85Blend-style ladder of in-between fills: either "fill up to this gauge mark" or "add this many litres", each with
 * the E85 / base amounts, the resulting E% and where the tank ends up. Built on calculateGaugeStop / calculateBlend,
 * so every row obeys ethanol + base <= the room it has, and a row's `addL` fed back as a custom volume reproduces it.
 */
export function buildBlendLadder(input: Omit<BlendInput, "fillLimitL">, mode: LadderMode): LadderRow[] {
  if (mode.kind === "gauge") {
    return LADDER_GAUGE_STOPS.map((stop) => {
      const g = calculateGaugeStop({ ...input, stopPercent: stop, mode: "fill" });
      return {
        key: `gauge-${stop.toFixed(2)}`,
        stop,
        stepL: null,
        ok: g.ok,
        belowCurrent: g.belowCurrent,
        overflow: g.overflow,
        unreachable: g.unreachable,
        currentVolumeL: g.currentVolumeL,
        addL: g.totalFillL,
        ethanolToAddL: g.ethanolToAddL,
        baseToAddL: g.baseToAddL,
        resultingEthanolPct: g.resultingEthanolPct,
      };
    });
  }
  return mode.stepsL
    .filter((stepL) => Number.isFinite(stepL) && stepL > 0)
    .map((stepL) => {
      const r = calculateBlend({ ...input, fillLimitL: stepL });
      return {
        key: `volume-${stepL.toFixed(3)}`,
        stop: null,
        stepL,
        ok: r.ok,
        belowCurrent: false,
        overflow: r.overflow,
        unreachable: r.unreachable,
        currentVolumeL: r.currentVolumeL,
        addL: r.totalFillL,
        ethanolToAddL: r.ethanolToAddL,
        baseToAddL: r.baseToAddL,
        resultingEthanolPct: r.resultingEthanolPct,
      };
    });
}

/**
 * ESTIMATE ONLY. An ECA / sensor E% reading plus the vehicle's bias (percentage points), kept within 0–100 and
 * rounded to 0.1. Used to suggest a tank E%; it is never written back into logs or pump presets.
 */
export function applyEcaBias(ecaPct: number, biasPts: number): number {
  const eca = Number.isFinite(ecaPct) ? ecaPct : 0;
  const bias = Number.isFinite(biasPts) ? biasPts : 0;
  return Math.round(clamp(eca + bias, 0, 100) * 10) / 10;
}

/** Fuel-trim reminder thresholds (percent / percentage points). */
export const TRIM_HIGH_LTFT_PCT = 10;
export const TRIM_HIGH_STFT_PCT = 15;
export const TRIM_SHIFT_LTFT_PTS = 5;

export type TrimReading = { ltft: number | null; stft: number | null };
export type TrimAlert =
  | { kind: "high"; name: "LTFT" | "STFT"; value: number }
  | { kind: "shift"; from: number; to: number; delta: number }
  | null;

/**
 * Flags trims worth a second look: a large absolute LTFT / STFT, or an LTFT that moved a lot since the previous
 * logged LTFT. Priority: high LTFT, high STFT, then LTFT shift. Missing readings are ignored.
 */
export function trimAlert(current: TrimReading, previous?: TrimReading | null): TrimAlert {
  const ok = (n: number | null | undefined): n is number => typeof n === "number" && Number.isFinite(n);
  if (ok(current.ltft) && Math.abs(current.ltft) >= TRIM_HIGH_LTFT_PCT) return { kind: "high", name: "LTFT", value: current.ltft };
  if (ok(current.stft) && Math.abs(current.stft) >= TRIM_HIGH_STFT_PCT) return { kind: "high", name: "STFT", value: current.stft };
  if (ok(current.ltft) && previous && ok(previous.ltft)) {
    const delta = Math.round(Math.abs(current.ltft - previous.ltft) * 10) / 10;
    if (delta >= TRIM_SHIFT_LTFT_PTS) return { kind: "shift", from: previous.ltft, to: current.ltft, delta };
  }
  return null;
}

/** Gauge snap stops offered by the "fill to gauge level" selector, as percent of the usable range. */
export const GAUGE_STOPS = [25, 50, 75, 100] as const;
export type GaugeStop = (typeof GAUGE_STOPS)[number];

export type GaugeStopInput = Omit<BlendInput, "fillLimitL"> & {
  /** Gauge level to fill up to, 0–100 (same scale as the level slider). */
  stopPercent: number;
  /** "fill": fill up to the stop. "splash": top up after fuel already pumped this stop. */
  mode: "fill" | "splash";
  alreadyPumpedL?: number;
  alreadyKind?: "ethanol" | "base";
  /** Hypothetical: start from the empty gauge, so only the reserve is left (at the tank's current ethanol %). */
  fromEmpty?: boolean;
};

export type GaugeStopResult = {
  ok: boolean;
  /** The stop is at or below the current level, so there is nothing to add. */
  belowCurrent: boolean;
  unreachable: boolean;
  overflow: boolean;
  reason: string | null;
  reasonCode: ReasonCode | null;
  stopPercent: number;
  stopVolumeL: number;
  currentVolumeL: number;
  /** Litres of room between the current level and the stop. ethanol + base never exceeds this. */
  roomL: number;
  baseToAddL: number;
  ethanolToAddL: number;
  totalFillL: number;
  resultingEthanolPct: number;
};

/**
 * Plan for filling up to one gauge stop. Built on calculateBlend / calculateSplash, so the same clamping
 * applies: ethanolToAddL + baseToAddL <= roomL, where roomL is the room up to the stop (not the neck).
 */
export function calculateGaugeStop(input: GaugeStopInput): GaugeStopResult {
  const usable = nonNeg(input.usableCapacityL);
  const reserve = clamp(nonNeg(input.reserveL), 0, usable);
  const stopPercent = clamp(input.stopPercent, 0, 100);
  const stopVolume = Math.min(usable, reserve + (stopPercent / 100) * Math.max(0, usable - reserve));
  const levelInput: BlendInput = input.fromEmpty
    ? { ...input, levelMode: "percent", levelPercent: 0, fillLimitL: null }
    : { ...input, fillLimitL: null };
  const here = calculateBlend(levelInput);
  const current = here.currentVolumeL;
  const gap = stopVolume - current;

  const base = {
    stopPercent,
    stopVolumeL: round3(stopVolume),
    currentVolumeL: current,
  };
  if (usable <= 0 || gap <= 0.0005) {
    return {
      ...base,
      ok: false,
      belowCurrent: usable > 0,
      unreachable: usable <= 0,
      overflow: false,
      reason: usable <= 0 ? here.reason : REASON_TEXT.gaugeAtOrAbove,
      reasonCode: usable <= 0 ? here.reasonCode : "gaugeAtOrAbove",
      roomL: 0,
      baseToAddL: 0,
      ethanolToAddL: 0,
      totalFillL: 0,
      resultingEthanolPct: here.resultingEthanolPct,
    };
  }
  const room = Math.max(0, floor3(gap));

  if (input.mode === "splash") {
    const r = calculateSplash({
      currentVolumeL: current,
      currentEthanolPct: input.currentEthanolPct,
      baseEthanolPct: input.baseEthanolPct,
      ethanolFuelPct: input.ethanolFuelPct,
      targetEthanolPct: input.targetEthanolPct,
      alreadyPumpedL: input.alreadyPumpedL ?? 0,
      alreadyKind: input.alreadyKind ?? "ethanol",
      roomL: room,
    });
    return {
      ...base,
      ok: r.ok,
      belowCurrent: false,
      unreachable: r.unreachable,
      overflow: r.overflow,
      reason: r.reason,
      reasonCode: r.reasonCode,
      roomL: room,
      baseToAddL: r.baseToAddL,
      ethanolToAddL: r.ethanolToAddL,
      totalFillL: round3(r.baseToAddL + r.ethanolToAddL),
      resultingEthanolPct: r.resultingEthanolPct,
    };
  }

  const r = calculateBlend({ ...levelInput, levelMode: "volume", currentVolumeL: current, fillLimitL: room });
  return {
    ...base,
    ok: r.ok,
    belowCurrent: false,
    unreachable: r.unreachable,
    overflow: r.overflow,
    reason: r.reason,
    reasonCode: r.reasonCode,
    roomL: room,
    baseToAddL: r.baseToAddL,
    ethanolToAddL: r.ethanolToAddL,
    totalFillL: r.totalFillL,
    resultingEthanolPct: r.resultingEthanolPct,
  };
}

/**
 * Water-separation tube. `gasolineLayer` is the fuel left floating on top
 * after the shake. Ethanol is what left the fuel layer. Water is only used
 * to warn when the sample was too dry to pull all the ethanol out.
 */
export function ethanolFromSeparation(sample: number, water: number, gasolineLayer: number): {
  ok: boolean;
  ethanolPct: number;
  /** English text (fallback). The UI builds the translated note from `noteCode` (+ ethanolPct / waterShort). */
  note: string;
  noteCode: "testerNoSample" | "testerLayerTooLarge" | "testerResult";
  /** The water looks too little for the ethanol that left the fuel, so the reading is low. */
  waterShort: boolean;
} {
  const s = nonNeg(sample);
  const w = nonNeg(water);
  const g = nonNeg(gasolineLayer);
  if (s <= 0) return { ok: false, ethanolPct: 0, note: "Enter the fuel sample volume.", noteCode: "testerNoSample", waterShort: false };
  if (g > s + 1e-6) {
    return { ok: false, ethanolPct: 0, note: "The gasoline layer cannot be larger than the sample.", noteCode: "testerLayerTooLarge", waterShort: false };
  }
  const pct = clamp(((s - g) / s) * 100, 0, 100);
  const absorbed = s - g;
  let note = `About E${pct.toFixed(1)}. Ethanol volume ≈ sample minus the top gasoline layer.`;
  const waterShort = w + 1e-6 < absorbed;
  if (waterShort) {
    note += " Water looks short of the ethanol that left the fuel — add more water and retest or the reading is low.";
  }
  return { ok: true, ethanolPct: round3(pct), note, noteCode: "testerResult", waterShort };
}

export type GuardrailInfo = { code: "guardDilution" | "guardOutside"; lo: number; hi: number; resultE: number };

/** Safe-window check for a calculated resulting ethanol percent, as data (the UI translates by `code`). */
export function blendGuardrailInfo(resultE: number, minE: number, maxE: number, bestDilutionE: number): GuardrailInfo | null {
  const lo = Math.min(minE, maxE);
  const hi = Math.max(minE, maxE);
  if (bestDilutionE > hi + TARGET_TOLERANCE_PCT) return { code: "guardDilution", lo, hi, resultE };
  if (resultE < lo - TARGET_TOLERANCE_PCT || resultE > hi + TARGET_TOLERANCE_PCT) return { code: "guardOutside", lo, hi, resultE };
  return null;
}

/** Same check as English text (fallback / existing callers). */
export function blendGuardrail(resultE: number, minE: number, maxE: number, bestDilutionE: number): string | null {
  const g = blendGuardrailInfo(resultE, minE, maxE, bestDilutionE);
  if (!g) return null;
  return g.code === "guardDilution"
    ? `Residual ethanol will not dilute into the safe window (E${g.lo}–E${g.hi}) in one fill. Plan another fill after you burn some of this tank.`
    : `Resulting E${g.resultE.toFixed(1)} is outside this tune's safe window (E${g.lo}–E${g.hi}).`;
}

/**
 * Linear octane estimate.
 *
 * Fuel already in the tank has no measured octane, so it is placed on the
 * straight line between base-fuel octane and ethanol-fuel octane using its
 * ethanol percent. Added fuel uses the pump octane the driver entered.
 * The result is the volume-weighted average. It is an estimate, not a lab AKI/RON.
 */
export function estimateOctane(input: OctaneInput): number {
  const current = nonNeg(input.currentVolumeL);
  const baseAdd = nonNeg(input.baseToAddL);
  const ethAdd = nonNeg(input.ethanolToAddL);
  const total = current + baseAdd + ethAdd;
  const baseOct = Number.isFinite(input.baseOctane) ? input.baseOctane : 0;
  const ethOct = Number.isFinite(input.ethanolOctane) ? input.ethanolOctane : baseOct;

  if (total <= 0) return round3(baseOct);

  const span = input.ethanolFuelPct - input.baseEthanolPct;
  let currentOct = baseOct;
  if (Math.abs(span) > 1e-9) {
    const t = (input.currentEthanolPct - input.baseEthanolPct) / span;
    currentOct = baseOct + clamp(t, -0.25, 1.25) * (ethOct - baseOct);
  }

  const blended = (current * currentOct + baseAdd * baseOct + ethAdd * ethOct) / total;
  if (!Number.isFinite(blended)) return round3(baseOct);
  return round3(blended);
}

/** Usable fill volume after calibration. Never negative. */
export function usableCapacityL(statedCapacityL: number, calibrationOffsetL: number): number {
  const stated = nonNeg(statedCapacityL);
  const offset = Number.isFinite(calibrationOffsetL) ? calibrationOffsetL : 0;
  return Math.max(0, stated + offset);
}
