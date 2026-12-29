import assert from "node:assert/strict";
import test from "node:test";
import {
  findVehiclePreset,
  PRESET_REGIONS,
  presetDefaults,
  presetRegionFor,
  resolvePreset,
  VEHICLE_PRESETS,
  type VehiclePreset,
} from "./vehicle-presets.ts";

const all = VEHICLE_PRESETS.flatMap((m) => m.presets.map((p) => ({ make: m, preset: p })));
const sane = (id: string, v: { tankCapacityL: number; reserveL: number; calibrationOffsetL: number }) => {
  assert.ok(v.tankCapacityL >= 30 && v.tankCapacityL <= 120, `${id} tank`);
  assert.ok(v.reserveL >= 0 && v.reserveL < v.tankCapacityL * 0.25, `${id} reserve`);
  assert.ok(Number.isFinite(v.calibrationOffsetL) && Math.abs(v.calibrationOffsetL) < v.tankCapacityL * 0.2, `${id} offset`);
};

test("ids are unique across makes and presets", () => {
  const ids = [...VEHICLE_PRESETS.map((m) => `make:${m.id}`), ...all.map(({ preset }) => preset.id)];
  assert.equal(new Set(ids).size, ids.length);
});

test("every global preset figure is a sane tank / reserve / offset estimate with a source and drivetrain", () => {
  for (const { preset: p } of all) {
    assert.ok(p.label.trim().length > 0, p.id);
    sane(p.id, p);
    assert.ok(p.sourceType === "spec-estimate" || p.sourceType === "owner-verified", `${p.id} sourceType`);
    assert.match(p.drivetrain, /^(RWD|AWD|FWD)(\/(RWD|AWD|FWD))?$/, `${p.id} drivetrain`);
  }
});

test("region overrides use real regions, change something, and still resolve to sane figures", () => {
  for (const { preset: p } of all) {
    for (const [region, o] of Object.entries(p.regions ?? {})) {
      assert.ok(PRESET_REGIONS.includes(region as never) && region !== "global", `${p.id} region ${region}`);
      assert.ok(o, `${p.id}/${region}`);
      const changes = (["tankCapacityL", "reserveL", "calibrationOffsetL"] as const).some((k) => o[k] !== undefined && o[k] !== p[k]);
      assert.ok(changes, `${p.id}/${region} override changes nothing`);
      sane(`${p.id}/${region}`, resolvePreset(p, region as never).values);
    }
  }
});

test("the requested lineup is present", () => {
  assert.deepEqual(
    VEHICLE_PRESETS.map((m) => m.id),
    ["bmw", "vag", "subaru", "jdm", "domestic"],
  );
  const ids = new Set(all.map(({ preset }) => preset.id));
  for (const id of [
    "bmw-e82-135i", "bmw-e9x-335i", "bmw-e9x-m3", "bmw-f80-f82-m3-m4", "bmw-f30-335i", "bmw-f30-340i", "bmw-g20-m340i", "bmw-g80-g82-m3-m4",
    "vag-golf-r-mk7", "vag-audi-s3-8v", "vag-audi-rs3-8v",
    "subaru-wrx-gd", "subaru-wrx-gr", "subaru-wrx-va",
    "jdm-gr-yaris", "jdm-supra-a90", "jdm-skyline-r34-gtr", "jdm-gtr-r35",
    "us-mustang-gt-s550", "us-camaro-ss-6g",
  ]) {
    assert.ok(ids.has(id), id);
  }
});

test("resolvePreset: global is the base, a region layers only its differences, no variant falls back to global", () => {
  const e9x = findVehiclePreset("bmw-e9x-335i")!.preset;
  assert.deepEqual(resolvePreset(e9x, "global").values, { tankCapacityL: 63, reserveL: 8, calibrationOffsetL: 0 });
  const us = resolvePreset(e9x, "us");
  assert.deepEqual(us.values, { tankCapacityL: 62, reserveL: 8, calibrationOffsetL: 0 }); // only the tank differs
  assert.equal(us.applied, "us");
  const au = resolvePreset(e9x, "au-nz");
  assert.equal(au.applied, "global");
  assert.equal(au.region, "au-nz");
  assert.equal(au.values.tankCapacityL, 63);
});

test("an owner-verified region override can carry its own source and figures", () => {
  const p: VehiclePreset = {
    id: "fixture",
    label: "Fixture",
    tankCapacityL: 60,
    reserveL: 8,
    calibrationOffsetL: 0,
    drivetrain: "RWD",
    sourceType: "spec-estimate",
    regions: { "au-nz": { tankCapacityL: 58.5, reserveL: 6.5, calibrationOffsetL: -1, sourceType: "owner-verified" } },
  };
  const r = resolvePreset(p, "au-nz");
  assert.equal(r.sourceType, "owner-verified");
  assert.deepEqual(r.values, { tankCapacityL: 58.5, reserveL: 6.5, calibrationOffsetL: -1 });
  assert.equal(resolvePreset(p, "us").sourceType, "spec-estimate");
});

test("a preset writes tank, reserve and gauge offset and nothing else, in every region", () => {
  for (const { preset } of all) {
    for (const region of PRESET_REGIONS) {
      assert.deepEqual(Object.keys(presetDefaults(preset, region)).sort(), ["calibrationOffsetL", "reserveL", "tankCapacityL"]);
    }
  }
  assert.equal(presetDefaults(findVehiclePreset("bmw-e9x-335i")!.preset).tankCapacityL, 63); // region argument is optional
  assert.equal(findVehiclePreset("nope"), null);
});

test("the app's active region maps to a preset region", () => {
  assert.equal(presetRegionFor("Australia"), "au-nz");
  assert.equal(presetRegionFor("United States"), "us");
  assert.equal(presetRegionFor("Canada"), "us");
  assert.equal(presetRegionFor("United Kingdom"), "eu-uk");
  assert.equal(presetRegionFor("Europe"), "eu-uk");
  assert.equal(presetRegionFor("Japan"), "jp");
  assert.equal(presetRegionFor("Thailand"), "global");
  assert.equal(presetRegionFor(""), "global");
});
