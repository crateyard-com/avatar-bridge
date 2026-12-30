// Describes the scripts on an avatar that this reader does not rebuild, so support can be added later.
// Only what the avatar's own file says: which script, which settings of which type, and what they point at.
// Texts are never copied, because people type names and paths there. Script code is never read.

import { modularScript } from './modular.js';

// Parts of the game's SDK, and the components that dynamics.js and additions.js read.
const KNOWN = new Set([
  '67cc4cb7839cd3741b63733d5adf0442', 'f78c4655b33cb5741983dc02e08899cf', '4ecd63eff847044b68db9453ce219299',
  '2a2c05204084d904aa4945ccff20d8e5', '80f1b8067b0760e4bb45023bc2e9de66', '58e2f01a24261a14cb82e6d3399e8b16',
]);
const SHARED = new Set(['m_ObjectHideFlags', 'm_CorrespondingSourceObject', 'm_PrefabInstance', 'm_PrefabAsset', 'm_PrefabParentObject',
  'm_PrefabInternal', 'm_GameObject', 'm_Enabled', 'm_EditorHideFlags', 'm_Script', 'm_Name', 'm_EditorClassIdentifier', 'references', 'serializedVersion']);
const OBJECTS = { 1: 'GameObject', 4: 'Transform', 224: 'Transform', 23: 'MeshRenderer', 137: 'SkinnedMeshRenderer', 114: 'Script', 74: 'AnimationClip', 91: 'AnimatorController', 221: 'AnimatorController', 206: 'BlendTree' };
// The main object of an asset file has a fixed ID.
const ASSETS = { 7400000: 'AnimationClip', 2100000: 'Material', 9100000: 'AnimatorController', 11400000: 'Data file', 2800000: 'Texture', 8300000: 'AudioClip', 4300000: 'Mesh', 100100000: 'Prefab', 11500000: 'Script' };
const MAX_SCRIPTS = 64, MAX_SETTINGS = 80, MAX_DEPTH = 4, MAX_VALUES = 4;

const word = value => typeof value === 'string' && /^[\w.<>`+ -]{1,120}$/.test(value) ? value : '';
const isVector = value => Object.keys(value).length > 1 && Object.entries(value).every(([key, part]) => /^[xyzwrgba]$/.test(key) && Number.isFinite(part));

/**
 * One entry per script: { id, name, assembly, count, reasons, settings, uses }.
 * settings maps the path of a setting to { type, values? } with up to four numbers seen. uses lists the kinds of objects it points at,
 * which is what the script can read or change.
 * names maps the GUID of a script file to its name. `unsupported` is from readFeatures, whose tool is read setting by setting.
 */
export function readScripts({ components, resolve, warn, names, unsupported = [] }) {
  const found = new Map();
  const reasons = new Map();
  for (const { feature, code } of unsupported) reasons.set(feature, (reasons.get(feature) ?? new Set()).add(code));

  function entry(id, name, assembly) {
    if (!found.has(id)) {
      if (found.size >= MAX_SCRIPTS) return warn('scripts-limit');
      found.set(id, { id, name, assembly, count: 0, reasons: new Set(), settings: new Map(), uses: new Set() });
    }
    const script = found.get(id);
    script.count++;
    return script;
  }

  function describe(script, doc, data) {
    const add = (path, type, value) => {
      if (!script.settings.has(path)) {
        if (script.settings.size >= MAX_SETTINGS) return;
        script.settings.set(path, { type, values: new Set() });
      }
      const { values } = script.settings.get(path);
      if (value !== undefined && values.size < MAX_VALUES) values.add(value);
    };
    const visit = (path, value, depth) => {
      if (Number.isFinite(value) || typeof value === 'boolean') return add(path, 'number', Number(value));
      if (!value || typeof value !== 'object') return add(path, 'text');
      if (Array.isArray(value)) {
        if (!value.length || depth >= MAX_DEPTH) return add(path, 'list');
        for (const item of value.slice(0, 8)) visit(`${path}[]`, item, depth + 1);
        return;
      }
      if ('fileID' in value) {
        if (value.fileID === '0' || !value.fileID) return add(path, 'link');
        const kind = OBJECTS[resolve(doc, value)?.type] ?? ASSETS[value.fileID] ?? 'Object';
        script.uses.add(kind);
        return add(path, `link to ${kind}`);
      }
      if ('rid' in value) return add(path, 'part');
      if (isVector(value)) return add(path, 'r' in value ? 'colour' : 'vector');
      if (depth >= MAX_DEPTH) return add(path, 'group');
      for (const [key, item] of Object.entries(value)) if (word(key) && !SHARED.has(key)) visit(path ? `${path}.${key}` : key, item, depth + 1);
    };
    visit('', data, 0);
  }

  for (const doc of components) {
    const { guid, fileID } = doc.data.m_Script ?? {};
    if (!guid || KNOWN.has(guid) || guid.startsWith('0000000000000000')) continue;
    // Settings saved by kind: { type: { class, ns, asm }, data }.
    const saved = doc.data.references, parts = (Array.isArray(saved?.RefIds) ? saved.RefIds : Object.values(saved ?? {})).filter(part => word(part?.type?.class));
    const read = parts.some(({ type }) => type.asm === 'VRCFury'), modular = modularScript(guid);
    if (modular) {
      const script = reasons.has(modular) && entry(`ModularAvatar:${modular}`, modular, 'ModularAvatar');
      if (!script) continue;
      for (const code of reasons.get(modular)) script.reasons.add(code);
      describe(script, doc, doc.data);
      continue;
    }
    if (!read) {
      const [assembly = '', space = '', name = ''] = String(doc.data.m_EditorClassIdentifier ?? '').split(':');
      const script = entry(`${guid}:${fileID}`, word(names?.get(guid)) || [word(space), word(name)].filter(Boolean).join('.'), word(assembly));
      if (script) describe(script, doc, doc.data);
    }
    for (const { type, data } of parts) {
      if (read && !reasons.has(type.class)) continue;
      const assembly = word(type.asm), script = entry(`${assembly}:${type.class}`, type.class, assembly);
      if (!script) continue;
      for (const code of reasons.get(type.class) ?? []) if (read) script.reasons.add(code);
      describe(script, doc, data ?? {});
    }
  }
  return [...found.values()].map(script => ({
    ...script, reasons: [...script.reasons].sort(), uses: [...script.uses].sort(),
    settings: Object.fromEntries([...script.settings].map(([path, { type, values }]) => [path, values.size ? { type, values: [...values] } : { type }])),
  }));
}
