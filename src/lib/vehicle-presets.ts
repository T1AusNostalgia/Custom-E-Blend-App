/**
 * Make -> chassis/model presets for the Cars tab, with optional per-region variants.
 *
 * A preset ONLY supplies tank capacity, reserve and gauge-calibration offset (all in litres). Name, make, model,
 * year, tunes and ECA bias are never touched. Numbers are rounded, typical-spec ESTIMATES unless a preset says
 * `sourceType: "owner-verified"`: tank size and the fuel left at "empty" vary by region, trim and model year, so the
 * UI always tells the user to verify.
 *
 * To extend:
 *  - add a preset to a make's `presets` (or a new make to VEHICLE_PRESETS), or
 *  - add a region figure under a preset's `regions` (only the fields that differ; the rest come from the global figure).
 * Ids must be unique across the whole table. `vehicle-presets.test.ts` checks ids, ranges and region overrides.
 */

/** Region variants offered by the picker. "global" is every preset's base figure. */
export type PresetRegion = "global" | "us" | "eu-uk" | "au-nz" | "jp";
export const PRESET_REGIONS: readonly PresetRegion[] = ["global", "us", "eu-uk", "au-nz", "jp"];
/** Short, language-neutral codes shown in the picker ("global" is translated in the UI). */
export const PRESET_REGION_CODES: Record<Exclude<PresetRegion, "global">, string> = {
  us: "US",
  "eu-uk": "EU/UK",
  "au-nz": "AU/NZ",
  jp: "JP",
};

/** "spec-estimate": rounded from typical published specs. "owner-verified": measured by an owner (e.g. at a fill-up). */
export type PresetSource = "spec-estimate" | "owner-verified";

/** The only vehicle fields a preset is allowed to set, all in litres. */
export type PresetValues = { tankCapacityL: number; reserveL: number; calibrationOffsetL: number };
export type PresetDefaults = PresetValues;

/** A region's figures: only what differs from the global ones, plus its own source type if it differs. */
export type PresetRegionOverride = Partial<PresetValues> & { sourceType?: PresetSource };

export type VehiclePreset = PresetValues & {
  /** Stable id, unique across all makes. */
  id: string;
  /** Chassis / model as people say it. Proper names, not translated. */
  label: string;
  /** Production years, free text, optional. */
  years?: string;
  /** Drivetrain acronym(s) for the note, e.g. "RWD", "AWD", "RWD/AWD". Not translated. */
  drivetrain: string;
  /** Where the global figures come from. */
  sourceType: PresetSource;
  /** Region-specific differences from the global figures. */
  regions?: Partial<Record<Exclude<PresetRegion, "global">, PresetRegionOverride>>;
};

export type VehiclePresetMake = {
  id: string;
  /** Display name. The "domestic" group is relabelled from translations in the UI. */
  label: string;
  presets: VehiclePreset[];
};

const est = "spec-estimate" as const;

export const VEHICLE_PRESETS: VehiclePresetMake[] = [
  {
    id: "bmw",
    label: "BMW",
    presets: [
      { id: "bmw-e82-135i", label: "E82 135i (N54)", years: "2008–2013", tankCapacityL: 53, reserveL: 7, calibrationOffsetL: 0, drivetrain: "RWD", sourceType: est },
      {
        id: "bmw-e9x-335i",
        label: "E90 / E92 335i (N54 / N55)",
        years: "2007–2013",
        tankCapacityL: 63,
        reserveL: 8,
        calibrationOffsetL: 0,
        drivetrain: "RWD",
        sourceType: est,
        regions: { us: { tankCapacityL: 62 } },
      },
      { id: "bmw-e9x-m3", label: "E90 / E92 / E93 M3 (S65)", years: "2008–2013", tankCapacityL: 63, reserveL: 8, calibrationOffsetL: 0, drivetrain: "RWD", sourceType: est },
      { id: "bmw-f80-f82-m3-m4", label: "F80 M3 / F82 M4 (S55)", years: "2014–2020", tankCapacityL: 60, reserveL: 8, calibrationOffsetL: 0, drivetrain: "RWD", sourceType: est },
      { id: "bmw-f30-335i", label: "F30 335i (N55)", years: "2012–2015", tankCapacityL: 60, reserveL: 8, calibrationOffsetL: 0, drivetrain: "RWD/AWD", sourceType: est },
      { id: "bmw-f30-340i", label: "F30 340i (B58)", years: "2016–2019", tankCapacityL: 60, reserveL: 8, calibrationOffsetL: 0, drivetrain: "RWD/AWD", sourceType: est },
      { id: "bmw-g20-m340i", label: "G20 M340i (B58)", years: "2019+", tankCapacityL: 59, reserveL: 7, calibrationOffsetL: 0, drivetrain: "RWD/AWD", sourceType: est },
      { id: "bmw-g80-g82-m3-m4", label: "G80 M3 / G82 M4 (S58)", years: "2021+", tankCapacityL: 59, reserveL: 7, calibrationOffsetL: 0, drivetrain: "RWD/AWD", sourceType: est },
    ],
  },
  {
    id: "vag",
    label: "VAG (VW / Audi)",
    presets: [
      { id: "vag-golf-gti-mk7", label: "Golf GTI Mk7 (MQB)", years: "2013–2020", tankCapacityL: 50, reserveL: 7, calibrationOffsetL: 0, drivetrain: "FWD", sourceType: est },
      { id: "vag-golf-gti-mk8", label: "Golf GTI Mk8 (MQB Evo)", years: "2020+", tankCapacityL: 50, reserveL: 7, calibrationOffsetL: 0, drivetrain: "FWD", sourceType: est },
      { id: "vag-golf-r-mk7", label: "Golf R Mk7 / 7.5 (MQB)", years: "2013–2020", tankCapacityL: 55, reserveL: 7, calibrationOffsetL: 0, drivetrain: "AWD", sourceType: est },
      { id: "vag-golf-r-mk8", label: "Golf R Mk8 (MQB Evo)", years: "2021+", tankCapacityL: 55, reserveL: 7, calibrationOffsetL: 0, drivetrain: "AWD", sourceType: est },
      { id: "vag-audi-s3-8v", label: "Audi S3 8V (MQB)", years: "2013–2020", tankCapacityL: 55, reserveL: 7, calibrationOffsetL: 0, drivetrain: "AWD", sourceType: est },
      { id: "vag-audi-rs3-8v", label: "Audi RS3 8V (5-cyl)", years: "2015–2020", tankCapacityL: 55, reserveL: 7, calibrationOffsetL: 0, drivetrain: "AWD", sourceType: est },
      { id: "vag-audi-b8-s4", label: "Audi A4 / S4 B8", years: "2008–2016", tankCapacityL: 64, reserveL: 8, calibrationOffsetL: 0, drivetrain: "AWD/FWD", sourceType: est },
    ],
  },
  {
    id: "subaru",
    label: "Subaru",
    presets: [
      { id: "subaru-wrx-gd", label: "WRX / STI GD", years: "2001–2007", tankCapacityL: 60, reserveL: 8, calibrationOffsetL: 0, drivetrain: "AWD", sourceType: est },
      { id: "subaru-wrx-gr", label: "WRX / STI GR / GV", years: "2008–2014", tankCapacityL: 60, reserveL: 8, calibrationOffsetL: 0, drivetrain: "AWD", sourceType: est },
      { id: "subaru-wrx-va", label: "WRX / STI VA", years: "2015–2021", tankCapacityL: 60, reserveL: 8, calibrationOffsetL: 0, drivetrain: "AWD", sourceType: est },
      { id: "subaru-wrx-vb", label: "WRX VB", years: "2022+", tankCapacityL: 61, reserveL: 8, calibrationOffsetL: 0, drivetrain: "AWD", sourceType: est },
      { id: "subaru-forester-xt", label: "Forester XT (SH / SJ)", years: "2009–2018", tankCapacityL: 60, reserveL: 8, calibrationOffsetL: 0, drivetrain: "AWD", sourceType: est },
    ],
  },
  {
    id: "jdm",
    label: "JDM",
    presets: [
      { id: "jdm-gr-yaris", label: "Toyota GR Yaris (G16E-GTS)", years: "2020+", tankCapacityL: 50, reserveL: 7, calibrationOffsetL: 0, drivetrain: "AWD", sourceType: est },
      { id: "jdm-supra-a90", label: "Toyota GR Supra A90 (B58)", years: "2019+", tankCapacityL: 52, reserveL: 7, calibrationOffsetL: 0, drivetrain: "RWD", sourceType: est },
      { id: "jdm-supra-a80", label: "Toyota Supra A80", years: "1993–2002", tankCapacityL: 70, reserveL: 8, calibrationOffsetL: 0, drivetrain: "RWD", sourceType: est },
      { id: "jdm-skyline-r32-gtr", label: "Nissan Skyline GT-R R32 (RB26)", years: "1989–1994", tankCapacityL: 72, reserveL: 9, calibrationOffsetL: 0, drivetrain: "AWD", sourceType: est },
      { id: "jdm-skyline-r33-gtr", label: "Nissan Skyline GT-R R33 (RB26)", years: "1995–1998", tankCapacityL: 80, reserveL: 10, calibrationOffsetL: 0, drivetrain: "AWD", sourceType: est },
      { id: "jdm-skyline-r34-gtr", label: "Nissan Skyline GT-R R34 (RB26)", years: "1999–2002", tankCapacityL: 80, reserveL: 10, calibrationOffsetL: 0, drivetrain: "AWD", sourceType: est },
      { id: "jdm-gtr-r35", label: "Nissan GT-R R35 (VR38)", years: "2009+", tankCapacityL: 74, reserveL: 9, calibrationOffsetL: 0, drivetrain: "AWD", sourceType: est },
      { id: "jdm-rx7-fd3s", label: "Mazda RX-7 FD3S", years: "1992–2002", tankCapacityL: 76, reserveL: 9, calibrationOffsetL: 0, drivetrain: "RWD", sourceType: est },
      { id: "jdm-evo-viii-ix", label: "Mitsubishi Lancer Evo VIII / IX", years: "2003–2007", tankCapacityL: 55, reserveL: 8, calibrationOffsetL: 0, drivetrain: "AWD", sourceType: est },
      { id: "jdm-evo-x", label: "Mitsubishi Lancer Evo X", years: "2007–2016", tankCapacityL: 55, reserveL: 8, calibrationOffsetL: 0, drivetrain: "AWD", sourceType: est },
      { id: "jdm-s2000", label: "Honda S2000 (AP1 / AP2)", years: "1999–2009", tankCapacityL: 50, reserveL: 7, calibrationOffsetL: 0, drivetrain: "RWD", sourceType: est },
      { id: "jdm-370z", label: "Nissan 370Z (Z34)", years: "2009–2020", tankCapacityL: 72, reserveL: 8, calibrationOffsetL: 0, drivetrain: "RWD", sourceType: est },
      { id: "jdm-86-brz", label: "Toyota 86 / Subaru BRZ (ZN6 / ZC6)", years: "2012–2020", tankCapacityL: 50, reserveL: 7, calibrationOffsetL: 0, drivetrain: "RWD", sourceType: est },
    ],
  },
  {
    id: "domestic",
    label: "Domestic (US)",
    presets: [
      {
        id: "us-mustang-gt-s550",
        label: "Ford Mustang GT (S550)",
        years: "2015–2023",
        tankCapacityL: 59,
        reserveL: 8,
        calibrationOffsetL: 0,
        drivetrain: "RWD",
        sourceType: est,
        regions: { "au-nz": { tankCapacityL: 61 } },
      },
      { id: "us-camaro-ss-6g", label: "Chevrolet Camaro SS (6th gen)", years: "2016+", tankCapacityL: 72, reserveL: 8, calibrationOffsetL: 0, drivetrain: "RWD", sourceType: est },
      { id: "us-challenger-charger", label: "Dodge Challenger / Charger (LC / LD)", years: "2015+", tankCapacityL: 70, reserveL: 8, calibrationOffsetL: 0, drivetrain: "RWD/AWD", sourceType: est },
      { id: "us-corvette-c7", label: "Chevrolet Corvette C7", years: "2014–2019", tankCapacityL: 70, reserveL: 8, calibrationOffsetL: 0, drivetrain: "RWD", sourceType: est },
      { id: "us-corvette-c8", label: "Chevrolet Corvette C8", years: "2020+", tankCapacityL: 70, reserveL: 8, calibrationOffsetL: 0, drivetrain: "RWD", sourceType: est },
    ],
  },
];

export type ResolvedPreset = {
  values: PresetValues;
  sourceType: PresetSource;
  /** The region the user asked for. */
  region: PresetRegion;
  /** The region whose figures were used: `region` when the preset has a variant for it, otherwise "global". */
  applied: PresetRegion;
};

/** The figures for one preset in one region: the global figures with that region's overrides laid on top. */
export function resolvePreset(p: VehiclePreset, region: PresetRegion = "global"): ResolvedPreset {
  const override = region === "global" ? undefined : p.regions?.[region];
  return {
    values: {
      tankCapacityL: override?.tankCapacityL ?? p.tankCapacityL,
      reserveL: override?.reserveL ?? p.reserveL,
      calibrationOffsetL: override?.calibrationOffsetL ?? p.calibrationOffsetL,
    },
    sourceType: override?.sourceType ?? p.sourceType,
    region,
    applied: override ? region : "global",
  };
}

/** Exactly what a preset may write into a vehicle: tank, reserve, gauge offset. Nothing else, ever. */
export function presetDefaults(p: VehiclePreset, region: PresetRegion = "global"): PresetDefaults {
  const { tankCapacityL, reserveL, calibrationOffsetL } = resolvePreset(p, region).values;
  return { tankCapacityL, reserveL, calibrationOffsetL };
}

export function findVehiclePreset(presetId: string): { make: VehiclePresetMake; preset: VehiclePreset } | null {
  for (const make of VEHICLE_PRESETS) {
    const preset = make.presets.find((p) => p.id === presetId);
    if (preset) return { make, preset };
  }
  return null;
}

/** Maps the app's active region (settings.activeRegion label) to the closest preset region. Unknown -> "global". */
export function presetRegionFor(regionLabel: string): PresetRegion {
  switch (regionLabel.trim().toLowerCase()) {
    case "united states":
    case "canada":
      return "us";
    case "united kingdom":
    case "europe":
      return "eu-uk";
    case "australia":
    case "new zealand":
      return "au-nz";
    case "japan":
      return "jp";
    default:
      return "global";
  }
}
