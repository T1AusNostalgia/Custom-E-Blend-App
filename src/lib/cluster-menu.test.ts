import assert from "node:assert/strict";
import test from "node:test";
import { translations } from "../i18n/translations.ts";
import {
  brandForMake,
  BMW_TEST_MENU,
  brandsFirst,
  CLUSTER_BRANDS,
  dismissHint,
  HINT_CLUSTER_BMW,
  isHintDismissed,
  restoreHint,
  vehicleBrand,
} from "./cluster-menu.ts";
import { VEHICLE_PRESETS } from "./vehicle-presets.ts";

test("every preset make is a cluster-reference brand (ids line up)", () => {
  for (const m of VEHICLE_PRESETS) assert.ok((CLUSTER_BRANDS as readonly string[]).includes(m.id), m.id);
});

test("make text is matched to a brand, whole words only", () => {
  assert.equal(brandForMake("BMW"), "bmw");
  assert.equal(brandForMake("bmw m"), "bmw");
  assert.equal(brandForMake("Volkswagen"), "vag");
  assert.equal(brandForMake("VW"), "vag");
  assert.equal(brandForMake("Audi"), "vag");
  assert.equal(brandForMake("Škoda"), "vag");
  assert.equal(brandForMake("Subaru"), "subaru");
  assert.equal(brandForMake("Nissan"), "jdm");
  assert.equal(brandForMake("Mitsubishi"), "jdm");
  assert.equal(brandForMake("Ford"), "domestic");
  assert.equal(brandForMake("Chevy"), "domestic");
  assert.equal(brandForMake("Mini"), null); // not BMW's cluster
  assert.equal(brandForMake("Hyundai"), null);
  assert.equal(brandForMake("Bmwish"), null); // not a whole word
  assert.equal(brandForMake(""), null);
});

test("a preset id beats the free-text make; name is the last resort", () => {
  assert.equal(vehicleBrand({ make: "", name: "", presetId: "bmw-e9x-335i" }), "bmw");
  assert.equal(vehicleBrand({ make: "Ford", name: "", presetId: "bmw-e9x-335i" }), "bmw"); // preset is exact
  assert.equal(vehicleBrand({ make: "BMW", name: "" }), "bmw");
  assert.equal(vehicleBrand({ make: "", name: "My BMW", presetId: "not-a-real-id" }), "bmw"); // unknown id falls back
  assert.equal(vehicleBrand({ make: "", name: "Daily" }), null);
  assert.equal(vehicleBrand({}), null);
});

test("brandsFirst puts the user's brand first and keeps the rest in order", () => {
  assert.deepEqual(brandsFirst(null), ["bmw", "vag", "subaru", "jdm", "domestic"]);
  assert.deepEqual(brandsFirst("jdm"), ["jdm", "bmw", "vag", "subaru", "domestic"]);
});

test("dismiss and restore are idempotent and leave other hints alone", () => {
  assert.equal(isHintDismissed(undefined, HINT_CLUSTER_BMW), false); // settings saved before the field existed
  assert.equal(isHintDismissed([], HINT_CLUSTER_BMW), false);
  const once = dismissHint(["other"], HINT_CLUSTER_BMW);
  assert.deepEqual(once, ["other", HINT_CLUSTER_BMW]);
  assert.deepEqual(dismissHint(once, HINT_CLUSTER_BMW), once); // dismissing twice does not duplicate
  assert.equal(isHintDismissed(once, HINT_CLUSTER_BMW), true);
  assert.deepEqual(restoreHint(once, HINT_CLUSTER_BMW), ["other"]); // only the BMW tip comes back
  assert.deepEqual(restoreHint(["other"], HINT_CLUSTER_BMW), ["other"]); // restoring a visible tip is a no-op
  assert.deepEqual(restoreHint(undefined, HINT_CLUSTER_BMW), []);
  const input = [HINT_CLUSTER_BMW];
  dismissHint(input, "x");
  restoreHint(input, HINT_CLUSTER_BMW);
  assert.deepEqual(input, [HINT_CLUSTER_BMW]); // inputs are never mutated
});

test("BMW tutorial pages are the documented test-menu pages", () => {
  assert.deepEqual(BMW_TEST_MENU, { enter: "01.00", unlock: "19.00", lr: "06.00", gauge: "06.01", raw: "06.02" });
});

test("every locale's BMW tutorial uses the page placeholders, the VIN-digit sum, and the read-only / no-VIN-stored notes", () => {
  for (const [locale, t] of Object.entries(translations)) {
    const tut = t as Record<string, string>;
    assert.match(tut.clusterTutStep1, /\{enter\}/, `${locale} step1`);
    assert.match(tut.clusterTutStep2, /\{unlock\}/, `${locale} step2`);
    assert.match(tut.clusterTutStep2, /5/, `${locale} step2 mentions 5 digits`);
    for (const ph of ["{lr}", "{gauge}", "{raw}"]) assert.ok(tut.clusterTutStep3.includes(ph), `${locale} step3 ${ph}`);
    assert.ok(tut.clusterTutStep3.includes("06.xx"), `${locale} step3 06.xx`);
    assert.ok(tut.clusterTutTitle.trim().length > 0 && tut.clusterTutRegion.trim().length > 0, locale);
    assert.match(tut.clusterTutSafety, /VIN/, `${locale} safety mentions VIN`); // "never asks for or stores your VIN"
    assert.match(tut.clusterBmwVin, /VIN/, `${locale} vin note`);
  }
});
