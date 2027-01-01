import { afterEach, beforeEach, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PNG } from 'pngjs';
import { compare } from '../cli/compare.js';

let root, before, after, diff;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'frames-'));
  before = join(root, 'before');
  after = join(root, 'after');
  diff = join(root, 'diff');
  mkdirSync(before);
  mkdirSync(after);
});
afterEach(() => rmSync(root, { recursive: true, force: true }));
const frame = (dir, name, pixels) => writeFileSync(join(dir, name), PNG.sync.write({ width: pixels.length / 4, height: 1, data: Buffer.from(pixels) }));

test('one visible channel change or lost opacity fails the comparison but transparent padding does not', () => {
  frame(before, 'face.png', [1, 2, 3, 0, 20, 30, 40, 255, 0, 0, 0, 255]);
  frame(after, 'face.png', [4, 5, 6, 0, 20, 31, 40, 255, 0, 0, 0, 0]);
  expect(compare(before, after, diff)).toEqual([{ name: 'face.png', changed: 2, pixels: 3, peak: 255 }]);
  const mask = PNG.sync.read(readFileSync(join(diff, 'face.png'))).data;
  expect([mask[3], mask[7], mask[11]]).toEqual([0, 255, 255]);
  expect(compare(before, before)[0].changed).toBe(0);
  expect(() => compare(before, after, before)).toThrow('EEXIST');
});

test('missing, extra and resized views cannot silently pass', () => {
  expect(() => compare(before, after)).toThrow('No reference');
  const black = [0, 0, 0, 255];
  frame(before, 'blink.png', black);
  frame(after, 'pose.png', black);
  frame(before, 'side.png', black);
  frame(after, 'side.png', [...black, ...black]);
  expect(compare(before, after).map(row => row.issue)).toEqual(['missing frame', 'extra frame', 'size 1x1 vs 2x1']);
});
