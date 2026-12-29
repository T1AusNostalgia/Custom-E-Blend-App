/**
 * Brand detection for the "Cluster / hidden fuel menu" reference card and the BMW contextual tip.
 *
 * Brand ids intentionally equal the make ids in vehicle-presets.ts, so a vehicle created from a preset maps to its
 * brand with no guessing. For vehicles without a preset the free-text Make (or Name) is matched.
 * The card text itself lives in translations.ts (clusterBmwMenu, clusterBmwVin, ...), not here.
 */
import { findVehiclePreset } from "./vehicle-presets.ts";

export type ClusterBrandId = "bmw" | "vag" | "subaru" | "jdm" | "domestic";
export const CLUSTER_BRANDS: readonly ClusterBrandId[] = ["bmw", "vag", "subaru", "jdm", "domestic"];

/**
 * Test-menu pages named in the BMW "check fuel level" tutorial. One source for the UI and the tests; the
 * translated steps take these as {enter} / {unlock} / {lr} / {gauge} / {raw} placeholders.
 */
export const BMW_TEST_MENU = {
  /** First page shown after holding the trip reset button with ignition on, engine off. */
  enter: "01.00",
  /** Lock / Unlock page. Where a code is asked, it is the sum of the last 5 VIN digits. */
  unlock: "19.00",
  /** Fuel pages (06.xx): left / right / total litres; gauge-side total; raw sender views where supported. */
  lr: "06.00",
  gauge: "06.01",
  raw: "06.02",
} as const;

/** Settings.hintsDismissed id for the BMW tip. One id, so dismissing it in Cars also hides it in Mix. */
export const HINT_CLUSTER_BMW = "cluster-bmw";

// Unicode-aware "whole word" (a plain \b treats letters like Š as non-word characters).
const word = (alternatives: string) => new RegExp(`(?<![\\p{L}\\p{N}_])(?:${alternatives})(?![\\p{L}\\p{N}_])`, "iu");
const PATTERNS: [ClusterBrandId, RegExp][] = [
  ["bmw", word("bmw")],
  ["vag", word("volkswagen|vw|audi|skoda|škoda|seat|cupra")],
  ["subaru", word("subaru")],
  ["jdm", word("toyota|nissan|honda|mazda|mitsubishi|lexus|infiniti|acura|suzuki|datsun")],
  ["domestic", word("ford|chevrolet|chevy|dodge|chrysler|jeep|gmc|cadillac|buick|lincoln|ram")],
];

export function brandForMake(text: string): ClusterBrandId | null {
  for (const [id, re] of PATTERNS) if (re.test(text)) return id;
  return null;
}

/** A preset id wins (it is exact); otherwise the Make text, then the Name. */
export function vehicleBrand(v: { make?: string; name?: string; presetId?: string }): ClusterBrandId | null {
  if (v.presetId) {
    const found = findVehiclePreset(v.presetId);
    if (found && (CLUSTER_BRANDS as readonly string[]).includes(found.make.id)) return found.make.id as ClusterBrandId;
  }
  return brandForMake(v.make ?? "") ?? brandForMake(v.name ?? "");
}

/** Dismissed-tip bookkeeping (settings.hintsDismissed). Pure, so the dismiss / restore round trip is testable. */
export function isHintDismissed(dismissed: readonly string[] | undefined, id: string): boolean {
  return (dismissed ?? []).includes(id);
}
export function dismissHint(dismissed: readonly string[] | undefined, id: string): string[] {
  return isHintDismissed(dismissed, id) ? [...(dismissed ?? [])] : [...(dismissed ?? []), id];
}
export function restoreHint(dismissed: readonly string[] | undefined, id: string): string[] {
  return (dismissed ?? []).filter((x) => x !== id);
}

/** All brands, with `first` (the user's car) moved to the front. */
export function brandsFirst(first: ClusterBrandId | null): ClusterBrandId[] {
  return first ? [first, ...CLUSTER_BRANDS.filter((b) => b !== first)] : [...CLUSTER_BRANDS];
}
