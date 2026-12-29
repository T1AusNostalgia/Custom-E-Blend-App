/**
 * Repairs UTF-8 punctuation that was once saved as Windows-1252 text, e.g. an en dash showing up as
 * "a-circumflex, euro sign, left double quote" (the bytes E2 80 93 read as three separate characters).
 * Only these known sequences are replaced, so anything else a user typed is left exactly as it was.
 */
const MOJIBAKE: [string, string][] = [
  ["\u00e2\u20ac\u201c", "\u2013"], // en dash        (bytes E2 80 93)
  ["\u00e2\u20ac\u201d", "\u2014"], // em dash        (bytes E2 80 94)
  ["\u00e2\u20ac\u02dc", "\u2018"], // left single quote
  ["\u00e2\u20ac\u2122", "\u2019"], // right single quote / apostrophe
  ["\u00e2\u20ac\u0153", "\u201c"], // left double quote
  ["\u00e2\u20ac\u009d", "\u201d"], // right double quote (byte 9D has no Windows-1252 character)
];

export function repairMojibake(text: string): string {
  return MOJIBAKE.reduce((out, [bad, good]) => out.split(bad).join(good), text);
}
