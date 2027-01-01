import { parse } from 'yaml';
import { isPhysBone, readDynamics } from './dynamics.js';
import { readControls } from './controls.js';
import { BONES, readFeatures } from './features.js';
import { readModular } from './modular.js';
import { readPlatforms, readScripts } from './scripts.js';
import { MODEL_ROOT } from './tree.js';

export { copyBehaviourAssets, readAvatarLayers } from './assets.js';
export { linksIn, readAddedObjects } from './additions.js';
export { CUTOUT_OF, matchMaterial, parseMaterial } from './materials.js';
export { unquote } from './text.js';

const descriptorGuid = '67cc4cb7839cd3741b63733d5adf0442';
const header = /^--- !u!(\d+) &(-?\d{1,20})( stripped)?\r?$/gm;
const types = new Set([1, 4, 23, 74, 91, 1101, 1102, 1107, 114, 137, 224, 1001, 221, 206, 1109]);
const list = value => Array.isArray(value) ? value : [];
const validName = name => typeof name === 'string' && name.length <= 200 && !/[\x00-\x1f/]/.test(name) ? name : '';

// Parse single objects rather than handing Unity directives or arbitrary tags to a loader.
// Neither a 64-bit file ID nor a numeric-looking GUID can round-trip through a JS number.
function fields(text) {
  const body = text.replace(/\b(fileID|guid|rid):[ \t]*(-?\d{1,20}|[a-f\d]{32})(?=[,}\s]|$)/g, '$1: "$2"');
  const value = parse(body, { logLevel: 'error', maxAliasCount: 0, uniqueKeys: true, resolveKnownTags: false });
  if (!value || typeof value !== 'object' || Object.keys(value).length !== 1) return;
  return Object.values(value)[0];
}

const MAX_LIST = 1000;

/** Changes one setting as a prefab does, by its path: `rows.Array.data[2].name`. False when there is no such setting. */
function override(data, path, value, reference) {
  const steps = path.replaceAll('.Array.data[', '[').replaceAll('[', '.[').split('.');
  let place = data;
  for (const [at, step] of steps.entries()) {
    const last = at === steps.length - 1, item = step.match(/^\[(\d+)\]$/)?.[1];
    if (step === 'Array' && steps[at + 1] === 'size' && at === steps.length - 2) {
      const size = Number(value);
      if (!Array.isArray(place) || !Number.isInteger(size) || size < 0 || size > MAX_LIST) return false;
      // New rows start as a copy of the last one, as in the editor.
      while (place.length < size) place.push(structuredClone(place.at(-1) ?? {}));
      place.length = size;
      return true;
    }
    const key = item === undefined ? step : Number(item), known = item === undefined ? !Array.isArray(place) && Object.hasOwn(place, key) : Array.isArray(place) && key < place.length;
    // A new row that started empty gets its settings one by one.
    const fresh = !known && item === undefined && !Array.isArray(place) && place !== data && /^\w+$/.test(key) && key !== '__proto__';
    if (!known && !fresh) return false;
    if (last) {
      if (place[key] && typeof place[key] === 'object' && !('fileID' in place[key]) && !reference) return false;
      place[key] = reference ?? value;
      return true;
    }
    if (fresh) place[key] = steps[at + 1].startsWith('[') || steps[at + 1] === 'Array' ? [] : {};
    // An empty list is saved as [] and an empty text as nothing.
    if (place[key] === null && (steps[at + 1].startsWith('[') || steps[at + 1] === 'Array')) place[key] = [];
    if (!place[key] || typeof place[key] !== 'object') return false;
    place = place[key];
  }
}

/**
 * A text asset index shared by selections from one archive. Unreferenced clips are never parsed.
 * names maps the GUID of a script file to its name. models are the GUIDs of the model files in the archive, so parts of clothing
 * with a file of its own can be named, as `@id:<guid>/<fileID>`.
 */
export function createReader(files, { names: scriptNames, models = [], paths } = {}) {
  const modelFiles = new Set(models);
  // Only resolve against this archive. Two different assets with the same
  // saved path are ambiguous, even when one happens to come first.
  const byPath = new Map();
  if (paths) for (const [guid, path] of paths) {
    const key = path.replaceAll('\\', '/').toLowerCase();
    byPath.set(key, byPath.has(key) ? null : guid);
  }
  const cache = new Map();
  let remaining = 32 * 1024 * 1024, objects = 50000;
  function index(guid, warn) {
    if (!cache.has(guid)) {
      const docs = new Map(), errors = new Set(), text = files.get(guid) || '';
      cache.set(guid, { docs, errors });
      if (text.length > remaining) errors.add('reader-limit');
      else {
        remaining -= text.length;
        const headers = text.matchAll(header);
        let match = headers.next().value;
        while (match) {
          if (--objects < 0) { errors.add('reader-limit'); break; }
          const [, kind, id, stripped] = match, type = Number(kind), start = match.index + match[0].length;
          match = headers.next().value;
          if (!types.has(type)) continue;
          const end = match?.index ?? text.length;
          if (end - start > 2 * 1024 * 1024) { errors.add('reader-limit'); continue; }
          if (docs.has(id)) { errors.add('reader-duplicate-id'); docs.clear(); break; }
          try {
            const data = fields(text.slice(start, end));
            if (!data || typeof data !== 'object' || Array.isArray(data)) errors.add('reader-invalid-object');
            else docs.set(id, { guid, id, type, data, stripped: !!stripped });
          } catch { errors.add('reader-invalid-object'); }
        }
        if (!docs.size && text.length && !text.includes('--- !u!')) errors.add('reader-not-text');
      }
    }
    const { docs, errors } = cache.get(guid);
    for (const code of errors) warn(code);
    return docs;
  }

  return function select({ root, model, meta = '' }) {
    const warnings = new Set(), warn = code => warnings.add(code);
    const resolve = (doc, ref) => {
      if (!ref?.fileID || ref.fileID === '0') return;
      const guid = ref.guid || doc.guid;
      return index(guid, warn).get(ref.fileID);
    };
    const names = new Map();
    for (const [, id, internal, name] of meta.matchAll(/^(?:    (-?\d+): |      \d+: (-?\d+)\r?\n    second: )(.+)$/gm)) {
      names.set(id || internal, validName(name.trim().replace(/^(['"])(.*)\1$/, '$2')));
    }
    const components = [], seen = new Set(), visited = [];
    const visit = (guid, depth, overrides = [], via) => {
      if (depth > 8 || seen.size >= 128) return warn('reader-limit');
      if (seen.has(guid)) return warn('reader-repeated-prefab');
      seen.add(guid);
      const docs = index(guid, warn);
      visited.push({ guid, docs, via });
      const removed = new Set(), changes = new Map();
      for (const edit of overrides) {
        const id = edit?.target?.fileID;
        if (!id || edit.target.guid !== guid || docs.get(id)?.type !== 114) continue;
        if (edit.remove) { removed.add(id); continue; }
        const { propertyPath: key, value, objectReference } = edit;
        const data = changes.get(id) ?? structuredClone(docs.get(id).data);
        const own = typeof key === 'string' && Object.hasOwn(data, key) && data[key];
        const link = objectReference?.fileID && (objectReference.fileID !== '0' || (own && typeof own === 'object')) ? { ...objectReference, guid: objectReference.guid || edit.owner } : null;
        if (typeof key !== 'string' || /^m_Script\b/.test(key) || !override(data, key, value, link)) {
          warn('reader-complex-override'); removed.add(id); continue;
        }
        changes.set(id, data);
      }
      for (const doc of docs.values()) {
        if (doc.type === 114 && !doc.stripped && !removed.has(doc.id)) {
          const data = changes.get(doc.id);
          components.push(data ? { ...doc, data } : doc);
        }
        if (doc.type !== 1001) continue;
        const source = doc.data.m_SourcePrefab?.guid ?? doc.data.m_ParentPrefab?.guid;
        if (!source || source === model) continue;
        if (!files.has(source)) { if (!modelFiles.has(source)) warn('reader-missing-prefab'); continue; }
        const mod = doc.data.m_Modification;
        visit(source, depth + 1, [...list(mod?.m_Modifications).map(edit => ({ ...edit, owner: guid })), ...list(mod?.m_RemovedComponents).map(target => ({ target, remove: true }))], { guid, doc });
      }
    };
    visit(root, 0);
    // The top object of clothing with a file of its own has the name the prefab gives it.
    function topName({ guid, data: { m_CorrespondingSourceObject: from, m_PrefabInstance } }) {
      if (!modelFiles.has(from?.guid) || from.guid === model || !MODEL_ROOT.has(from.fileID)) return '';
      const placed = index(guid, warn).get(m_PrefabInstance?.fileID);
      const edit = list(placed?.data.m_Modification?.m_Modifications).find(({ target: of, propertyPath }) => of?.guid === from.guid && MODEL_ROOT.has(of.fileID) && propertyPath === 'm_Name');
      return validName(String(edit?.value ?? ''));
    }
    function target(doc, ref, depth = 0) {
      if (!ref?.fileID || ref.fileID === '0' || depth > 12) return '';
      if (ref.guid === model && model) return names.get(ref.fileID) || `@id:${ref.fileID}`;
      if (ref.guid && !seen.has(ref.guid)) return modelFiles.has(ref.guid) ? `@id:${ref.guid}/${ref.fileID}` : '';
      const item = resolve(doc, ref);
      if (!item) return '';
      if (item.stripped) return topName(item) || target(item, item.data.m_CorrespondingSourceObject, depth + 1);
      if (item.type === 1) return validName(item.data.m_Name);
      return target(item, item.data.m_GameObject, depth + 1);
    }
    const descriptors = components.filter(({ data }) => data.m_Script?.guid === descriptorGuid &&
      (data.m_Script.fileID === '542108242' || data.expressionsMenu || data.expressionParameters));
    const platforms = readPlatforms({ components, resolve, isPhysBone });
    const ctx = { components, descriptor: descriptors[0], resolve, target, warn, pcOnly: platforms.pcOnly };
    const result = { version: 1, dynamics: { bones: [], colliders: [] }, controls: { parameters: [], toggles: [] } };
    if (descriptors.length > 1) warn('reader-multiple-avatars');
    else if (![...warnings].some(code => ['reader-limit', 'reader-duplicate-id', 'reader-invalid-object', 'reader-repeated-prefab'].includes(code))) {
      result.dynamics = readDynamics(ctx);
      const replacements = new Set();
      const features = readFeatures({ ...ctx, paths, byPath, replacements });
      if (replacements.size) result.replacements = [...replacements];
      readModular({ ...ctx, visited, bones: BONES }, features);
      result.controls = readControls(ctx, features);
      if (features && Object.values(features).some(value => Array.isArray(value) && value.length)) result.features = features;
    }
    const scripts = readScripts({ components, resolve, warn, names: scriptNames, unsupported: result.features?.unsupported, platforms });
    if (scripts.length) result.scripts = scripts;
    return { ...result, warnings: [...warnings] };
  };
}

export const readAvatar = ({ files, names, models, paths, ...selection }) => createReader(files, { names, models, paths })(selection);
