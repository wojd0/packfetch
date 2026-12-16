import assert from "node:assert/strict";
import { test } from "node:test";
import { machoMinimumOs } from "../scripts/update-fastfetch.js";

function thinMacho(encodedVersion, command = 0x32) {
  const slice = Buffer.alloc(64);
  slice.writeUInt32LE(0xfeedfacf, 0);
  slice.writeUInt32LE(1, 16);
  slice.writeUInt32LE(command, 32);
  slice.writeUInt32LE(24, 36);
  slice.writeUInt32LE(encodedVersion, command === 0x32 ? 44 : 40);
  return slice;
}

function fatMacho(slices) {
  const header = Buffer.alloc(8 + slices.length * 20);
  header.writeUInt32BE(0xcafebabe, 0);
  header.writeUInt32BE(slices.length, 4);
  let offset = header.length;
  slices.forEach((slice, index) => {
    header.writeUInt32BE(offset, 8 + index * 20 + 8);
    header.writeUInt32BE(slice.length, 8 + index * 20 + 12);
    offset += slice.length;
  });
  return Buffer.concat([header, ...slices]);
}

test("reads the minimum macOS version of a thin Mach-O executable", () => {
  assert.equal(machoMinimumOs(thinMacho((15 << 16) | (2 << 8))), "15.2");
  assert.equal(machoMinimumOs(thinMacho(10 << 16 | 13 << 8, 0x24)), "10.13");
});

test("reads the highest minimum macOS version of a universal executable", () => {
  assert.equal(machoMinimumOs(fatMacho([thinMacho(15 << 16), thinMacho(26 << 16)])), "26.0");
});
