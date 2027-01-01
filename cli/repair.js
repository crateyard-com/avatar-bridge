#!/usr/bin/env bun
// Repairs a copy of a prefab in a text-serialised Unity project, without Unity.
// It only reads files inside the project, never runs or downloads anything and never changes an existing file.

import { closeSync, lstatSync, openSync, readdirSync, readFileSync, readSync, unlinkSync, writeFileSync } from 'node:fs';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { createReader } from 'avatar-bridge';
import { parse } from 'yaml';

const USAGE = 'Usage: bun cli/repair.js Assets/path.prefab [--dry-run] [--project <folder that holds Assets>]';
const MAX_PREFAB = 32 * 1024 * 1024, MAX_ASSET = 16 * 1024 * 1024, MAX_ENTRIES = 500_000, MAX_DEPTH = 64, PAGE = 8;

const SDK = '67cc4cb7839cd3741b63733d5adf0442';
const DESCRIPTOR = '542108242', MENU_SCRIPT = '-340790334', PARAMETERS_SCRIPT = '-1506855854';
// The kinds of asset an add-on entry may be reconnected to: the class and file ID of the main object.
const KINDS = { anim: ['74', '7400000'], mat: ['21', '2100000'], controller: ['91', '9100000'], asset: ['114', '11400000'] };
const VALUE_TYPES = { int: 0, float: 1, bool: 2 };

const HEADER = /^--- !u!(\d+) &(-?\d{1,20})(?: stripped)?\r?$/;
// An add-on stores an asset as `id: <guid>|<path>` followed by the link itself. Unity may fold a long path over more lines.
const STORED = /^([ \t]*)(id:[ \t]+)(["']?)([a-f\d]{32})\|([^\n]*(?:\n\1[ \t]+[^\n]*)*)(\n\1objRef:[ \t]*)(\{[^}]*\})/gm;
const ANY_GUID = /\bguid:[ \t\r\n]*([a-f\d]{32})/g;

class Refused extends Error {}
const refuse = message => { throw new Refused(message); };

const stat = path => {
  try { return lstatSync(path); } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
};
const builtIn = guid => guid.startsWith('0000000000000000');
const posix = path => path.split(sep).join('/');

/** The text of a regular file, or a refusal: links, large, binary and wrongly encoded files are never read. */
function readText(path, limit, label) {
  const info = stat(path);
  if (!info) refuse(`${label} does not exist`);
  if (!info.isFile()) refuse(`${label} is not a regular file (links are never followed)`);
  if (info.size > limit) refuse(`${label} is too large`);
  const bytes = readFileSync(path);
  if (bytes.includes(0)) refuse(`${label} is binary; set Unity to save assets as text`);
  try {
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
  } catch {
    return refuse(`${label} is not valid UTF-8 text`);
  }
}

function metaGuid(path, buffer) {
  const handle = openSync(path, 'r');
  try {
    const length = readSync(handle, buffer, 0, buffer.length, 0);
    return buffer.toString('utf8', 0, length).match(/^guid:[ \t]*([a-f\d]{32})\r?$/m)?.[1];
  } finally {
    closeSync(handle);
  }
}

/** Every GUID Unity would know, with the file it belongs to. Linked folders and files are counted, never opened. */
function indexProject(root) {
  const assets = new Map(), byPath = new Map(), buffer = Buffer.alloc(1024);
  let entries = 0, linked = 0;

  function add(guid, file, path) {
    const known = assets.get(guid);
    if (known) known.duplicate = true;
    else assets.set(guid, { file, path, duplicate: false });
    if (!file) return;
    const key = path.toLowerCase();
    byPath.set(key, byPath.has(key) ? null : guid);
  }

  function walk(folder, path, depth) {
    if (depth > MAX_DEPTH) refuse('The project folders are nested too deeply');
    const found = readdirSync(folder, { withFileTypes: true });
    if ((entries += found.length) > MAX_ENTRIES) refuse('The project has too many files');
    const kinds = new Map(found.map(entry => [entry.name, entry]));
    for (const entry of found) {
      const { name } = entry;
      // Unity does not import hidden files and folders.
      if (name.startsWith('.') || name.endsWith('~')) continue;
      if (entry.isSymbolicLink()) linked++;
      else if (entry.isDirectory()) walk(join(folder, name), `${path}/${name}`, depth + 1);
      if (!name.endsWith('.meta') || !entry.isFile()) continue;
      const guid = metaGuid(join(folder, name), buffer), base = name.slice(0, -5);
      if (guid && kinds.has(base)) add(guid, kinds.get(base).isFile() ? join(folder, base) : null, `${path}/${base}`);
    }
  }

  const isFolder = path => {
    const info = stat(path);
    if (info?.isSymbolicLink()) linked++;
    return !!info?.isDirectory();
  };
  walk(join(root, 'Assets'), 'Assets', 0);
  const packages = isFolder(join(root, 'Packages'));
  if (packages) walk(join(root, 'Packages'), 'Packages', 0);
  // Downloaded packages are installed too. Unity shows them under Packages/<name>, and a folder there replaces them.
  const cache = join(root, 'Library', 'PackageCache');
  if (isFolder(join(root, 'Library')) && isFolder(cache)) {
    for (const entry of readdirSync(cache, { withFileTypes: true })) {
      if (entry.isSymbolicLink()) { linked++; continue; }
      const name = entry.name.split('@')[0];
      if (entry.isDirectory() && (!packages || !stat(join(root, 'Packages', name)))) walk(join(cache, entry.name), `Packages/${name}`, 0);
    }
  }
  return { assets, byPath, linked };
}

/** What the reader asks for is read when it asks, and only for a GUID that belongs to exactly one regular file. */
class ProjectFiles extends Map {
  constructor(assets, problems) {
    super();
    this.assets = assets;
    this.problems = problems;
    this.remaining = 32 * 1024 * 1024;
  }

  get(guid) {
    if (super.has(guid)) return super.get(guid);
    const asset = this.assets.get(guid);
    let text;
    if (asset?.duplicate) this.problems.add(`GUID ${guid} belongs to more than one file, so it was not used`);
    else if (asset && !asset.file) this.problems.add(`${asset.path} is a folder or a link, so it was not read`);
    else if (asset) {
      try {
        text = readText(asset.file, Math.min(this.remaining, MAX_ASSET), asset.path);
        this.remaining -= Buffer.byteLength(text);
      } catch (error) {
        if (!(error instanceof Refused)) throw error;
        this.problems.add(error.message);
      }
    }
    super.set(guid, text);
    return text;
  }

  has(guid) {
    return this.assets.has(guid);
  }
}

/** The objects of a file as `{ type, id, start, end }`, or a refusal when it is not what Unity writes. */
function documents(text, label) {
  if (!text.startsWith('%YAML')) refuse(`${label} is not a Unity text asset`);
  const found = [], ids = new Set();
  for (const line of text.matchAll(/^---[^\n]*$/gm)) {
    const header = line[0].match(HEADER);
    if (!header) refuse(`${label} has a damaged object header`);
    const [, type, id] = header;
    if (ids.has(id)) refuse(`${label} uses the ID ${id} twice`);
    ids.add(id);
    if (found.length) found.at(-1).end = line.index;
    found.push({ type, id, start: line.index, end: text.length });
  }
  if (!found.length) refuse(`${label} holds no objects`);
  return found;
}

/** The settings of one object, or a refusal when they cannot be read. */
function settings(text, label) {
  const body = text.slice(text.indexOf('\n') + 1).replace(/\b(fileID|guid):[ \t]*(-?\d{1,20}|[a-f\d]{32})(?=[,}\s]|$)/g, '$1: "$2"');
  try {
    const value = Object.values(parse(body, { logLevel: 'error', maxAliasCount: 0, resolveKnownTags: false }))[0];
    if (value && typeof value === 'object') return value;
  } catch {}
  return refuse(`${label} has an object that cannot be read`);
}

/** Reconnects add-on entries whose GUID is gone to the one asset at exactly the saved path. */
function relink(text, project, notes) {
  const relinked = [], unresolved = [];
  const result = text.replace(STORED, (all, indent, key, quote, stored, rest, between, link) => {
    const id = link.match(/\bfileID:\s*(-?\d+)/)?.[1];
    const direct = !!id && id !== '0';
    const current = (direct && link.match(/\bguid:\s*([a-f\d]{32})/)?.[1]) || stored;
    if (project.assets.has(current) || builtIn(current) || (direct && !link.includes('guid:'))) return all;
    let saved;
    try { saved = parse(`v: ${quote}${stored}|${rest}`, { logLevel: 'error' }).v; } catch {}
    const path = typeof saved === 'string' ? saved.slice(33).replaceAll('\\', '/') : '';
    const skip = why => {
      notes.push(`Not reconnected: ${path || current}: ${why}`);
      unresolved.push(current);
      return all;
    };
    if (!path) return skip('no saved path');
    const key_ = path.toLowerCase(), guid = project.byPath.get(key_);
    if (guid === null) return skip('more than one file has this path');
    if (!guid) return skip('nothing is at the saved path');
    const asset = project.assets.get(guid), extension = key_.split('.').at(-1);
    if (asset.duplicate) return skip('the GUID of the file at this path is used twice');
    if (!Object.hasOwn(KINDS, extension)) return skip('this kind of asset is not reconnected');
    const [type, main] = KINDS[extension];
    if (direct && id !== main) return skip('the link is to a part inside the file, which a path cannot prove');
    let found;
    try {
      found = documents(readText(asset.file, MAX_ASSET, asset.path), asset.path);
    } catch (error) {
      if (!(error instanceof Refused)) throw error;
      return skip(error.message);
    }
    if (!found.some(doc => doc.id === main && doc.type === type)) return skip('the file at this path is a different kind of asset');
    relinked.push({ path: asset.path, from: current, to: guid });
    return `${indent}${key}${quote}${guid}|${rest}${between}{fileID: ${main}, guid: ${guid}, type: 2}`;
  });
  return { text: result, relinked, unresolved };
}

const scalar = value => JSON.stringify(value);

function assetObject(id, script, name, body) {
  return `--- !u!114 &${id}
MonoBehaviour:
  m_ObjectHideFlags: 0
  m_CorrespondingSourceObject: {fileID: 0}
  m_PrefabInstance: {fileID: 0}
  m_PrefabAsset: {fileID: 0}
  m_GameObject: {fileID: 0}
  m_Enabled: 1
  m_EditorHideFlags: 0
  m_Script: {fileID: ${script}, guid: ${SDK}, type: 3}
  m_Name: ${scalar(name)}
  m_EditorClassIdentifier:
${body}`;
}

const yamlFile = objects => `%YAML 1.1\n%TAG !u! tag:unity3d.com,2011:\n${objects.join('')}`;

function parametersAsset(name, parameters) {
  const rows = parameters.map(entry => `  - name: ${scalar(entry.name)}
    valueType: ${VALUE_TYPES[entry.type]}
    saved: ${Number(entry.saved)}
    defaultValue: ${Number(entry.default)}
    networkSynced: ${Number(entry.synced)}
`).join('');
  return yamlFile([assetObject('11400000', PARAMETERS_SCRIPT, name, `  isEmpty: 0\n  parameters:\n${rows}`)]);
}

/** One file holding the menu and its submenus. VRChat shows eight controls a page, so longer pages continue under "More". */
function menuAsset(name, items) {
  const folder = () => ({ entries: [], folders: new Map() });
  const top = folder();
  for (const item of items) {
    let place = top;
    for (const label of item.folders) {
      if (!place.folders.has(label)) {
        const next = folder();
        place.folders.set(label, next);
        place.entries.push({ name: label, folder: next });
      }
      place = place.folders.get(label);
    }
    place.entries.push(item);
  }
  const objects = [];
  let last = 11400000;
  function page(id, title, entries) {
    const shown = entries.length > PAGE ? [...entries.slice(0, PAGE - 1), { name: 'More', more: entries.slice(PAGE - 1) }] : entries;
    const at = objects.push('') - 1;
    const rows = shown.map(entry => {
      let type = 103, parameter = '', value = 1, sub = '{fileID: 0}', dials = ' []';
      if (entry.folder || entry.more) {
        const child = String(last += 2);
        page(child, entry.name, entry.more ?? entry.folder.entries);
        sub = `{fileID: ${child}}`;
      } else if (entry.type === 'slider') {
        type = 203;
        dials = `\n    - name: ${scalar(entry.sub[0])}`;
      } else {
        type = 102;
        ({ parameter, value } = entry);
      }
      return `  - name: ${scalar(entry.name)}
    icon: {fileID: 0}
    type: ${type}
    parameter:
      name: ${scalar(parameter)}
    value: ${value}
    style: 0
    subMenu: ${sub}
    subParameters:${dials}
    labels: []
`;
    }).join('');
    objects[at] = assetObject(id, MENU_SCRIPT, title, `  Parameters: {fileID: 0}\n  controls:\n${rows}`);
  }
  page('11400000', name, top.entries);
  return yamlFile(objects);
}

/** The parameter names a surviving menu and its submenus use. */
function menuParameters(files, guid, id) {
  const names = new Set(), seen = new Set(), parsed = new Map();
  const walk = (guid, id, depth) => {
    const key = `${guid}:${id}`, text = files.get(guid);
    if (!text || seen.has(key) || depth > 8 || seen.size >= 512) return;
    seen.add(key);
    if (!parsed.has(guid)) parsed.set(guid, documents(text, 'A menu file'));
    const found = parsed.get(guid).find(doc => doc.id === id);
    if (!found) return;
    const { controls } = settings(text.slice(found.start, found.end), 'A menu file');
    for (const control of Array.isArray(controls) ? controls : []) {
      for (const used of [control?.parameter, ...(Array.isArray(control?.subParameters) ? control.subParameters : [])]) {
        if (used?.name) names.add(String(used.name));
      }
      const sub = control?.subMenu;
      if (sub?.fileID && sub.fileID !== '0') walk(sub.guid ?? guid, sub.fileID, depth + 1);
    }
  };
  walk(guid, id, 0);
  return names;
}

/**
 * Puts back a menu or parameter file that is gone, from the controller that is still there. Only the avatar component is handed
 * to the reader, so that controls an add-on brings itself are never written into the avatar's own files.
 */
function restoreExpressions(text, project, output, notes) {
  const none = { text, files: [], restored: [] };
  const avatars = documents(text, 'The prefab').filter(doc => {
    if (doc.type !== '114') return false;
    const body = text.slice(doc.start, doc.end);
    return new RegExp(`^  m_Script:\\s*\\{fileID:\\s*${DESCRIPTOR},\\s*guid:\\s*${SDK},`, 'm').test(body);
  });
  if (!avatars.length) {
    if (/^PrefabInstance:/m.test(text)) notes.push('The avatar component is not in this file (variant or nested prefab), so expression files were not checked');
    return none;
  }
  if (avatars.length > 1) {
    notes.push('More than one avatar component, so expression files were not checked');
    return none;
  }
  const [{ start, end }] = avatars;
  const body = text.slice(start, end);
  const field = name => new RegExp(`^(  ${name}:\\s*)\\{[^}]*\\}`, 'm');
  const link = name => {
    const found = body.match(field(name))?.[0] ?? '';
    const id = found.match(/\bfileID:\s*(-?\d+)/)?.[1], guid = found.match(/\bguid:\s*([a-f\d]{32})/)?.[1];
    return { id, guid, missing: !!guid && id !== '0' && !builtIn(guid) && !project.assets.has(guid) };
  };
  const menu = link('expressionsMenu'), parameters = link('expressionParameters');
  if (!menu.missing && !parameters.missing) return none;
  const what = [menu.missing && 'menu', parameters.missing && 'parameter file'].filter(Boolean).join(' and ');
  if (/^  customExpressions: 0\r?$/m.test(body)) {
    notes.push(`Missing ${what}, but custom expressions are turned off on this avatar`);
    return none;
  }
  if (menu.missing && parameters.missing) {
    notes.push('Menu and parameter file are both missing; one of the two is needed to restore the other');
    return none;
  }

  const problems = new Set(), files = new ProjectFiles(project.assets, problems), key = 'repair-target';
  files.set(key, `${text.slice(0, text.indexOf('--- !u!'))}${body}`);
  const result = createReader(files)({ root: key });
  notes.push(...problems);
  // That the file being restored is missing is already known.
  const codes = result.warnings.filter(code => /^(controls|reader)-/.test(code) && !/^controls-missing-(menu|parameters)$/.test(code));
  if (codes.length) notes.push(`Reader: ${codes.join(', ')}`);
  if (problems.size) return none;

  let name, file, content, restored;
  if (menu.missing) {
    const items = result.features?.menu ?? [];
    if (items.length) {
      name = `${output}.menu`;
      file = 'expressionsMenu';
      content = menuAsset(name, items);
      restored = items.map(item => `menu ${item.type}: ${[...item.folders, item.name].join('/')}`);
      notes.push('The menu holds only the switches and dials the controller proves. Icons, order, buttons, puppets and other controls are lost');
    }
  } else {
    const rows = result.features?.parameters ?? [];
    if (rows.length) {
      name = `${output}.parameters`;
      file = 'expressionParameters';
      content = parametersAsset(name, rows);
      restored = rows.map(row => `parameter ${row.type}: ${row.name} (default ${row.default})`);
      notes.push('Restored parameters are synced and not saved, because the original choice is lost. Check this in Unity');
      const cost = rows.reduce((sum, row) => sum + (row.type === 'bool' ? 1 : 8), 0);
      if (cost > 256) notes.push(`The parameters need ${cost} synced bits; VRChat allows 256`);
    }
    const declared = new Set(rows.map(row => row.name));
    try {
      const unknown = [...menuParameters(files, menu.guid, menu.id)].filter(used => !declared.has(used));
      if (unknown.length) notes.push(`The menu also uses parameters that could not be restored: ${unknown.join(', ')}`);
    } catch (error) {
      if (!(error instanceof Refused)) throw error;
      notes.push(error.message);
    }
  }
  if (!content) {
    notes.push(`Missing ${what}: the controller does not prove anything that can be put back`);
    return none;
  }
  return { files: [{ name: `${name}.asset`, content }], restored, field: field(file), start, end, text };
}

function newGuid(seed, project) {
  for (let salt = 0; ; salt++) {
    const guid = new Bun.CryptoHasher('sha256').update(`${salt}\0${seed}`).digest('hex').slice(0, 32);
    if (!project.assets.has(guid)) return guid;
  }
}

const importer = (guid, lines) => `fileFormatVersion: 2
guid: ${guid}
${lines}
  externalObjects: {}
  userData:
  assetBundleName:
  assetBundleVariant:
`;

function target(project, input) {
  const path = resolve(project, input), inside = relative(project, path), parts = inside.split(sep);
  if (isAbsolute(inside) || parts[0] !== 'Assets' || parts.length < 2) refuse('The prefab must be inside the Assets folder of the project');
  if (!path.endsWith('.prefab')) refuse('The file must be a .prefab');
  let place = project;
  for (const part of parts) {
    place = join(place, part);
    if (stat(place)?.isSymbolicLink()) refuse(`${input} goes through a link; links are never followed`);
  }
  return path;
}

/**
 * Repairs one prefab into new files beside it. Returns what was or would be done:
 * { files, relinked, restored, notes, missing }, all paths relative to the project.
 */
export function repair({ project = '.', path, dryRun = false }) {
  const root = resolve(project), source = target(root, path);
  const original = readText(source, MAX_PREFAB, 'The prefab');
  documents(original, 'The prefab');
  const index = indexProject(root), notes = [];
  const stem = `${basename(source, '.prefab')}.repaired`, folder = dirname(source);

  const linked = relink(original, index, notes);
  const expressions = restoreExpressions(linked.text, index, stem, notes);
  let prefab = expressions.text;
  const outputs = [], created = new Set(), seed = `${posix(relative(root, join(folder, stem)))}\0${original}`;
  for (const { name, content } of expressions.files) {
    const guid = newGuid(`${name}\0${seed}`, index);
    created.add(guid);
    const chunk = prefab.slice(expressions.start, expressions.end)
      .replace(expressions.field, (all, key) => `${key}{fileID: 11400000, guid: ${guid}, type: 2}`);
    prefab = prefab.slice(0, expressions.start) + chunk + prefab.slice(expressions.end);
    outputs.push([name, content], [`${name}.meta`, importer(guid, 'NativeFormatImporter:\n  mainObjectFileID: 11400000')]);
  }

  if (prefab !== original) {
    const guid = newGuid(`prefab\0${seed}`, index), meta = stat(`${source}.meta`)
      ? readText(`${source}.meta`, MAX_ASSET, 'The prefab meta file') : null;
    const kept = meta && /^guid:.*$/m.test(meta) ? meta.replace(/^guid:[^\r\n]*/m, `guid: ${guid}`) : importer(guid, 'PrefabImporter:');
    outputs.push([`${stem}.prefab`, prefab], [`${stem}.prefab.meta`, kept]);
  }

  const written = outputs.map(([name]) => join(folder, name));
  for (const file of written) if (stat(file)) refuse(`${posix(relative(root, file))} already exists; move it away first. Nothing was written`);
  if (!dryRun) {
    const made = [];
    try {
      for (const [at, [, content]] of outputs.entries()) {
        const fd = openSync(written[at], 'wx');
        made.push(written[at]);
        try { writeFileSync(fd, content); } finally { closeSync(fd); }
      }
    } catch (error) {
      for (const file of made) unlinkSync(file);
      throw error;
    }
  }

  const missing = new Set(linked.unresolved);
  for (const [, guid] of prefab.matchAll(ANY_GUID)) {
    if (!index.assets.has(guid) && !builtIn(guid) && !created.has(guid)) missing.add(guid);
  }
  if (index.linked) notes.push(`${index.linked} linked files or folders were not opened; an asset reported missing may be inside one`);
  return {
    files: written.map(file => posix(relative(root, file))),
    relinked: linked.relinked,
    restored: expressions.restored ?? [],
    notes,
    missing: [...missing],
  };
}

/** Runs the command line and returns its exit code: 0 done or nothing broken, 1 refused, 2 wrong use, 3 broken but not repairable. */
export function main(args, { log = console.log, error = console.error } = {}) {
  let project, path, dryRun = false;
  for (let at = 0; at < args.length; at++) {
    const arg = args[at];
    if (arg === '--dry-run') dryRun = true;
    else if (arg === '--project' && args[at + 1]) project = args[++at];
    else if (arg === '--help') return log(USAGE), 0;
    else if (arg.startsWith('-') || path) return error(USAGE), 2;
    else path = arg;
  }
  if (!path) return error(USAGE), 2;
  let result;
  try {
    result = repair({ project, path, dryRun });
  } catch (problem) {
    if (!(problem instanceof Refused) && !problem.code) throw problem;
    error(`Error: ${problem.message}`);
    return 1;
  }
  const { files, relinked, restored, notes, missing } = result;
  // Names come from project files, so nothing in them may steer the terminal.
  const say = line => log(line.replace(/[\x00-\x1f\x7f-\x9f]/g, '?'));
  for (const { path, from, to } of relinked) say(`Reconnected ${path} (${from} -> ${to})`);
  for (const entry of restored) say(`Restored ${entry}`);
  for (const note of notes) say(`Note: ${note}`);
  if (missing.length) say(`Still missing (${missing.length} GUIDs not in this project): ${missing.join(', ')}`);
  for (const file of files) say(`${dryRun ? 'Would write' : 'Wrote'} ${file}`);
  if (!files.length) say('No repaired copy was made.');
  return !files.length && missing.length ? 3 : 0;
}

if (import.meta.main) process.exitCode = main(Bun.argv.slice(2));
