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
  /** If set, add this many litres instead of filling to the neck. */
  fillLimitL?: number | null;
};

export type BlendResult = {
  /** True when the clamped fill lands on the target within tolerance. */
  ok: boolean;
  /** Human-readable reason when ok is false. Null when the blend is achievable. */
  reason: string | null;
  usableCapacityL: number;
  currentVolumeL: number;
  spaceL: number;
  baseToAddL: number;
  ethanolToAddL: number;
  totalFillL: number;
  resultingEthanolPct: number;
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
 * brought up to usable capacity.
 *
 * Let C be usable capacity, V current volume, S = C − V.
 * Vb + Ve = S
 * (V·Ce + Vb·Eb + Ve·Ee) / C = T
 * ⇒ Ve = (T·C − V·Ce − S·Eb) / (Ee − Eb)
 *
 * Ve is clamped to [0, S]. If the clamp moves the result off the target, the
 * blend is reported impossible (tank too full, already past the target and the
 * pumps cannot pull it back, identical pump ethanol, etc.).
 */
export function calculateBlend(input: BlendInput): BlendResult {
  const usable = nonNeg(input.usableCapacityL);
  const reserve = clamp(nonNeg(input.reserveL), 0, usable);
  const aboveReserve = Math.max(0, usable - reserve);

  let current: number;
  if (input.levelMode === "volume") {
    current = clamp(nonNeg(input.currentVolumeL), 0, usable);
  } else {
    const pct = clamp(input.levelPercent, 0, 100) / 100;
    current = reserve + pct * aboveReserve;
  }
  current = clamp(current, 0, usable);

  const spaceToNeck = Math.max(0, usable - current);
  let space = spaceToNeck;
  let limitNote: string | null = null;
  if (input.fillLimitL != null && Number.isFinite(input.fillLimitL)) {
    const wanted = nonNeg(input.fillLimitL);
    if (wanted > spaceToNeck + 1e-6) {
      limitNote = "That partial fill is larger than the space left in the tank.";
      space = spaceToNeck;
    } else {
      space = wanted;
    }
  }
  const ce = frac(input.currentEthanolPct);
  const eb = frac(input.baseEthanolPct);
  const ee = frac(input.ethanolFuelPct);
  const target = frac(input.targetEthanolPct);

  const empty: BlendResult = {
    ok: false,
    reason: "Tank capacity is zero. Set a usable tank size on the vehicle.",
    usableCapacityL: round3(usable),
    currentVolumeL: round3(current),
    spaceL: 0,
    baseToAddL: 0,
    ethanolToAddL: 0,
    totalFillL: 0,
    resultingEthanolPct: round3(ce * 100),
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
    const ok = Math.abs(resulting - target * 100) <= TARGET_TOLERANCE_PCT;
    return {
      ok,
      reason: ok
        ? null
        : "Tank is already full, so the blend cannot change. Use some fuel or lower the current level.",
      usableCapacityL: round3(usable),
      currentVolumeL: round3(current),
      spaceL: 0,
      baseToAddL: 0,
      ethanolToAddL: 0,
      totalFillL: 0,
      resultingEthanolPct: round3(resulting),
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
  const baseAdd = Math.max(0, space - ethAdd);
  const resulting = ethanolOf(baseAdd, ethAdd);
  const ok = Math.abs(resulting - target * 100) <= TARGET_TOLERANCE_PCT;

  let reason: string | null = null;
  if (!ok) {
    if (current <= 1e-6 && Math.abs(ee - eb) < 1e-9) {
      reason = "Base fuel and ethanol fuel have the same ethanol content, so the target cannot be reached.";
    } else if (space < usable && current > 0) {
      const allBase = ethanolOf(space, 0);
      const allEth = ethanolOf(0, space);
      const lo = Math.min(allBase, allEth, ce * 100);
      const hi = Math.max(allBase, allEth, ce * 100);
      if (target * 100 < lo - TARGET_TOLERANCE_PCT || target * 100 > hi + TARGET_TOLERANCE_PCT) {
        reason =
          "Target is outside the range you can reach with the fuel already in the tank. The tank is too full, or both pumps sit on the wrong side of the target.";
      } else {
        reason = "This fill cannot hit the target exactly with the current tank level and pump ethanol.";
      }
    } else {
      reason = "This fill cannot hit the target exactly with these pump ethanol contents.";
    }
  }

  const achieved = ok && !limitNote;
  return {
    ok: achieved,
    reason: achieved ? null : (reason ?? limitNote),
    usableCapacityL: round3(usable),
    currentVolumeL: round3(current),
    spaceL: round3(spaceToNeck),
    baseToAddL: round3(baseAdd),
    ethanolToAddL: round3(ethAdd),
    totalFillL: round3(baseAdd + ethAdd),
    resultingEthanolPct: round3(resulting),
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
};

export type SplashResult = {
  ok: boolean;
  reason: string | null;
  baseToAddL: number;
  ethanolToAddL: number;
  resultingEthanolPct: number;
};

/**
 * One pump is already in the tank from this stop. Solve the other pump so the
 * combined tank hits the target. Does not try to fill to the neck.
 */
export function calculateSplash(input: SplashInput): SplashResult {
  const current = nonNeg(input.currentVolumeL);
  const pumped = nonNeg(input.alreadyPumpedL);
  const ce = frac(input.currentEthanolPct);
  const eb = frac(input.baseEthanolPct);
  const ee = frac(input.ethanolFuelPct);
  const t = frac(input.targetEthanolPct);
  const knownEth = input.alreadyKind === "ethanol" ? pumped : 0;
  const knownBase = input.alreadyKind === "base" ? pumped : 0;
  const v = current + pumped;

  const finish = (baseAdd: number, ethAdd: number, ok: boolean, reason: string | null): SplashResult => {
    const total = current + knownBase + baseAdd + knownEth + ethAdd;
    const ethanol = current * ce + (knownBase + baseAdd) * eb + (knownEth + ethAdd) * ee;
    const pct = total <= 0 ? 0 : clamp((ethanol / total) * 100, 0, 100);
    return {
      ok,
      reason,
      baseToAddL: round3(knownBase + baseAdd),
      ethanolToAddL: round3(knownEth + ethAdd),
      resultingEthanolPct: round3(pct),
    };
  };

  if (pumped <= 0 && current <= 0) {
    return finish(0, 0, false, "Enter what is already in the tank or what you already pumped.");
  }

  if (input.alreadyKind === "ethanol") {
    const denom = eb - t;
    if (Math.abs(denom) < 1e-9) {
      const pct = v <= 0 ? 0 : ((current * ce + pumped * ee) / v) * 100;
      const ok = Math.abs(pct - t * 100) <= TARGET_TOLERANCE_PCT;
      return finish(0, 0, ok, ok ? null : "Base fuel matches the target ethanol, so more of it cannot correct the blend.");
    }
    const vb = (t * v - current * ce - pumped * ee) / denom;
    if (!Number.isFinite(vb) || vb < -1e-6) {
      return finish(0, 0, false, "More base fuel cannot bring this mix to the target. The ethanol already pumped is on the wrong side of the target.");
    }
    return finish(Math.max(0, vb), 0, true, null);
  }

  const denom = ee - t;
  if (Math.abs(denom) < 1e-9) {
    const pct = v <= 0 ? 0 : ((current * ce + pumped * eb) / v) * 100;
    const ok = Math.abs(pct - t * 100) <= TARGET_TOLERANCE_PCT;
    return finish(0, 0, ok, ok ? null : "Ethanol fuel matches the target, so more of it cannot correct the blend.");
  }
  const ve = (t * v - current * ce - pumped * eb) / denom;
  if (!Number.isFinite(ve) || ve < -1e-6) {
    return finish(0, 0, false, "More ethanol cannot bring this mix to the target.");
  }
  return finish(0, Math.max(0, ve), true, null);
}

/**
 * Water-separation tube. `gasolineLayer` is the fuel left floating on top
 * after the shake. Ethanol is what left the fuel layer. Water is only used
 * to warn when the sample was too dry to pull all the ethanol out.
 */
export function ethanolFromSeparation(sample: number, water: number, gasolineLayer: number): {
  ok: boolean;
  ethanolPct: number;
  note: string;
} {
  const s = nonNeg(sample);
  const w = nonNeg(water);
  const g = nonNeg(gasolineLayer);
  if (s <= 0) return { ok: false, ethanolPct: 0, note: "Enter the fuel sample volume." };
  if (g > s + 1e-6) return { ok: false, ethanolPct: 0, note: "The gasoline layer cannot be larger than the sample." };
  const pct = clamp(((s - g) / s) * 100, 0, 100);
  const absorbed = s - g;
  let note = `About E${pct.toFixed(1)}. Ethanol volume ≈ sample minus the top gasoline layer.`;
  if (w + 1e-6 < absorbed) {
    note += " Water looks short of the ethanol that left the fuel — add more water and retest or the reading is low.";
  }
  return { ok: true, ethanolPct: round3(pct), note };
}

/** Safe-window check for a calculated resulting ethanol percent. */
export function blendGuardrail(resultE: number, minE: number, maxE: number, bestDilutionE: number): string | null {
  const lo = Math.min(minE, maxE);
  const hi = Math.max(minE, maxE);
  if (bestDilutionE > hi + TARGET_TOLERANCE_PCT) {
    return `Residual ethanol will not dilute into the safe window (E${lo}–E${hi}) in one fill. Plan another fill after you burn some of this tank.`;
  }
  if (resultE < lo - TARGET_TOLERANCE_PCT || resultE > hi + TARGET_TOLERANCE_PCT) {
    return `Resulting E${resultE.toFixed(1)} is outside this tune's safe window (E${lo}–E${hi}).`;
  }
  return null;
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
