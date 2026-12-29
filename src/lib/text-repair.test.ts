    import assert from "node:assert/strict";
import test from "node:test";
import { repairMojibake } from "./text-repair.ts";

// Produce real mojibake the way it happens: UTF-8 bytes read as Windows-1252.
const garble = (text: string) => new TextDecoder("windows-1252").decode(new TextEncoder().encode(text));

test("each punctuation mark that was garbled comes back exactly", () => {
  for (const ch of ["\u2013", "\u2014", "\u2018", "\u2019", "\u201c", "\u201d"]) {
    const garbled = garble(ch);
    assert.notEqual(garbled, ch, `U+${ch.charCodeAt(0).toString(16)} should actually be garbled by the decode`);
    assert.equal(repairMojibake(garbled), ch, `U+${ch.charCodeAt(0).toString(16)}`);
  }
});

test("the old FlexMix default seasonal note is repaired", () => {
  const garbled = "Winter pump E85 is often closer to E51\u00e2\u20ac\u201cE70. Edit the ethanol pump % before you blend.";
  assert.equal(garble("Winter pump E85 is often closer to E51\u2013E70. Edit the ethanol pump % before you blend."), garbled);
  assert.equal(repairMojibake(garbled), "Winter pump E85 is often closer to E51\u2013E70. Edit the ethanol pump % before you blend.");
});

test("clean text, a lone a-circumflex and empty text are left alone; repair is idempotent", () => {
  assert.equal(repairMojibake("E51\u2013E70"), "E51\u2013E70");
  assert.equal(repairMojibake("My note: \u00e2 is a letter"), "My note: \u00e2 is a letter");
  assert.equal(repairMojibake(""), "");
  const once = repairMojibake(garble("\u201cquoted\u201d \u2013 and it\u2019s"));
  assert.equal(once, "\u201cquoted\u201d \u2013 and it\u2019s");
  assert.equal(repairMojibake(once), once);
});
