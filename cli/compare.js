import { mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { PNG } from 'pngjs';

function frames(dir) {
  return new Set(readdirSync(dir, { withFileTypes: true })
    .filter(file => file.isFile() && /\.png$/i.test(file.name)).map(file => file.name));
}

function decode(file) {
  if (statSync(file).size > 64 * 1024 * 1024) throw new Error(`PNG exceeds 64 MiB: ${file}`);
  const bytes = readFileSync(file);
  if (bytes.length < 24 || bytes.toString('ascii', 12, 16) !== 'IHDR' || bytes.readUInt32BE(16) * bytes.readUInt32BE(20) > 16777216) {
    throw new Error(`Invalid PNG or over 16 megapixels: ${file}`);
  }
  return PNG.sync.read(bytes);
}

// Compare visible RGBA, not compressed bytes. Ignore only RGB that is fully
// transparent on both sides. Even one changed lash should fail an exact match.
function compareFrame(reference, candidate, name, output) {
  const { width, height, data: a } = decode(join(reference, name));
  const next = decode(join(candidate, name));
  if (width !== next.width || height !== next.height) return { name, issue: `size ${width}x${height} vs ${next.width}x${next.height}` };
  const b = next.data;
  let changed = 0, peak = 0, diff;
  for (let i = 0; i < a.length; i += 4) {
    if (!a[i + 3] && !b[i + 3]) continue;
    const delta = Math.max(Math.abs(a[i] - b[i]), Math.abs(a[i + 1] - b[i + 1]), Math.abs(a[i + 2] - b[i + 2]), Math.abs(a[i + 3] - b[i + 3]));
    if (!delta) continue;
    changed++;
    peak = Math.max(peak, delta);
    if (output) {
      diff ??= Buffer.alloc(a.length);
      diff[i] = 255;
      diff[i + 1] = 255 - delta;
      diff[i + 3] = 255;
    }
  }
  if (diff) writeFileSync(join(output, name), PNG.sync.write({ width, height, data: diff }), { flag: 'wx' });
  return { name, changed, pixels: width * height, peak };
}

export function compare(reference, candidate, output) {
  const before = frames(reference), after = frames(candidate);
  if (!before.size) throw new Error('No reference PNGs found');
  if (output) mkdirSync(output);
  const rows = [];
  for (const name of [...new Set([...before, ...after])].sort()) {
    if (!before.has(name)) rows.push({ name, issue: 'extra frame' });
    else if (!after.has(name)) rows.push({ name, issue: 'missing frame' });
    else rows.push(compareFrame(reference, candidate, name, output));
  }
  return rows;
}

if (import.meta.main) {
  try {
    const args = Bun.argv.slice(2);
    if (args.length < 2 || args.length > 3) throw new Error('Usage: bun run compare reference-dir candidate-dir [new-diff-dir]');
    const rows = compare(...args);
    console.log(JSON.stringify(rows, null, 2));
    if (rows.some(row => row.issue || row.changed)) process.exitCode = 1;
  } catch (error) {
    console.error(error.message);
    process.exitCode = 2;
  }
}
