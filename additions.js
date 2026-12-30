/**
 * Copies what somebody added to a model in Unity: sounds, particles, lights, touch reactions and constraints. Like the animations
 * (assets.js) their settings stay as they were written, and only parts named here pass. What points to a bone of the
 * model is written down, because the finished avatar can have new bones. The caller connects those again.
 */

import { placeSockets } from './sockets.js';
import { classId, unquote } from './text.js';

// Unity's own parts, by class number.
const PARTS = new Map([
  ['65', 'box colliders'], ['135', 'sphere colliders'], ['136', 'capsule colliders'],
  ['82', 'sounds'], ['198', 'particles'], ['199', 'particles'], ['96', 'particles'], ['120', 'particles'], ['108', 'lights'],
  ['1773428102', 'constraints'], ['1818360608', 'constraints'], ['1818360609', 'constraints'], ['1818360610', 'constraints'], ['895512359', 'constraints'], ['1183024399', 'constraints'],
]);
// VRChat's own parts, by the DLL they are in and their class.
const scripts = (guid, space, names, kind) => names.map((name) => [`${guid}:${classId(space + name)}`, kind]);
const SCRIPTS = new Map([
  ...scripts('67cc4cb7839cd3741b63733d5adf0442', 'VRC.SDK3.Avatars.Components', ['VRCStation'], 'stations'),
  ...scripts('80f1b8067b0760e4bb45023bc2e9de66', 'VRC.SDK3.Dynamics.Contact.Components', ['VRCContactSender', 'VRCContactReceiver'], 'contacts'),
  ...scripts('58e2f01a24261a14cb82e6d3399e8b16', 'VRC.SDK3.Dynamics.Constraint.Components', ['Parent', 'Position', 'Rotation', 'Scale', 'Aim', 'LookAt'].map((name) => `VRC${name}Constraint`), 'constraints'),
  ...scripts('67cc4cb7839cd3741b63733d5adf0442', 'VRC.SDK3.Avatars.Components', ['VRCSpatialAudioSource'], 'sounds'),
]);

const HEADER = /^--- !u!(\d+) &(-?\d{1,20})( stripped)?$/;
const SCRIPT = /^ {2}m_Script:\s+\{fileID:\s+(-?\d{1,20}),\s+guid:\s+([a-f0-9]{32}),\s+type:\s+3\}$/m;
const MAX_OBJECTS = 400, MAX_DEPTH = 6;
// The top object of every model has these numbers in Unity.
const MODEL_ROOT = new Set(['-8679921383154817045', '919132149155446097', '100000', '400000']);

const link = (body, name) => body.match(new RegExp(`^  ${name}:\\s+\\{fileID:\\s+(-?\\d+)(?:,\\s+guid:\\s+([a-f0-9]{32}))?`, 'm'));

function kindOf(type, body) {
  if (type !== '114') return PARTS.get(type) ?? null;
  const [, id, guid] = body.match(SCRIPT) ?? [];
  return SCRIPTS.get(`${guid}:${id}`) ?? null;
}

function readObjects(text) {
  const found = new Map();
  for (const part of text.replaceAll('\r\n', '\n').split(/\n(?=--- !u!)/)) {
    const end = part.indexOf('\n'), header = part.slice(0, end).match(HEADER);
    if (!header) continue;
    const [, type, id, stripped] = header;
    found.set(id, { id, type, stripped: Boolean(stripped), body: part.slice(end + 1) });
  }
  placeSockets(found);
  return found;
}

/**
 * Every link in an object's text to another object of the same file, with Unity's name for the setting that holds it.
 * @returns {{ property: string, id: string, at: number, length: number }[]}
 */
export function linksIn(body) {
  const found = [], parents = [];
  let at = 0;
  for (const line of body.split('\n')) {
    const [, space, dash, key, value] = line.match(/^( *)(- )?(?:([\w ]+?):(?: |$))?(.*)$/);
    let depth = space.length;
    // A list lies as deep as the setting it belongs to, and its items are told apart by their dash.
    while (parents.length && (parents.at(-1).depth > depth || (parents.at(-1).depth === depth && !(dash && parents.at(-1).list !== undefined)))) parents.pop();
    if (dash) {
      const owner = parents.findLast(({ item }) => !item);
      if (owner) {
        owner.list = (owner.list ?? -1) + 1;
        while (parents.at(-1) !== owner) parents.pop();
        parents.push({ depth: depth + 1, name: `Array.data[${owner.list}]`, item: true });
      }
      depth += 2;
    }
    // The first name is the kind of object itself.
    const path = parents.slice(1).map(({ name }) => name);
    const target = value.match(/^\{fileID: (-?\d+)\}$/);
    if (target && target[1] !== '0') found.push({ property: [...path, ...(key ? [key] : [])].join('.'), id: target[1], at: at + line.length - value.length, length: value.length });
    if (key && !value) parents.push({ depth, name: key, list: dash ? undefined : -1 });
    at += line.length + 1;
  }
  return found;
}

/**
 * @param {{ guid: string, text: string, attachment?: boolean }[]} containers the prefabs and scenes of one avatar, the outermost first. Mark referenced accessory prefabs as attachments.
 * @param {string} model the guid of its model
 * @returns {{ groups: { parent: string, name: string, prefab: string, root: string, onto?: boolean, links: { object: string, property: string, target: string }[] }[], kinds: string[], files: string[] }}
 *   parent and target are "" for the avatar itself, or "@id:" and Unity's number for a part of the model. files are guids in the prefabs.
 */
export function readAddedObjects(containers, model) {
  const parsed = new Map(containers.map(({ guid, text }) => [guid, readObjects(text)]));
  // What a placeholder in one file stands for in the model.
  const inModel = (guid, id, depth = 0) => {
    const object = parsed.get(guid)?.get(id);
    if (!object?.stripped || depth > MAX_DEPTH) return null;
    const [, source, owner] = link(object.body, 'm_CorrespondingSourceObject') ?? [];
    if (owner !== model) return owner ? inModel(owner, source, depth + 1) : null;
    return MODEL_ROOT.has(source) ? '' : `@id:${source}`;
  };
  const groups = [], kinds = new Set(), files = new Set();
  let objects = 0, records = 0;
  for (const { guid, attachment } of containers) {
    if (attachment) continue;
    const all = parsed.get(guid);
    // An accessory can be a separate prefab. Follow only instances parented to this model.
    for (const instance of all.values()) {
      if (instance.type !== '1001') continue;
      const source = link(instance.body, 'm_SourcePrefab')?.[2];
      if (source === model || !parsed.has(source)) continue;
      const parent = inModel(guid, instance.body.match(/^    m_TransformParent: \{fileID: (-?\d+)\}/m)?.[1]);
      if (parent === null) continue;
      const parts = parsed.get(source);
      records += parts.size;
      if (records > MAX_OBJECTS * 6) return { groups: [], kinds: ['too-many'], files: [] };
      const own = attached(parts, instance.body, source, id => inModel(guid, id));
      collect(own.parts, () => parent, own.links, `${source}/${instance.id}`);
    }
    collect(all, top => inModel(guid, link(top.body, 'm_Father')?.[1]), [], '', guid);
  }
  if (objects > MAX_OBJECTS) return { groups: [], kinds: ['too-many'], files: [] };
  return { groups, kinds: [...kinds], files: [...files] };

  function collect(all, parentOf, overrides, key, guid) {
    const transforms = [...all.values()].filter(({ type, stripped }) => type === '4' && !stripped);
    const children = Map.groupBy(transforms, ({ body }) => link(body, 'm_Father')?.[1]);
    const parts = Map.groupBy([...all.values()].filter(({ type, stripped, body }) => !stripped && kindOf(type, body)), ({ body }) => link(body, 'm_GameObject')?.[1]);
    // One part that sits on the model itself gets an empty object of its own. onto says it belongs on the parent.
    for (const [owner, own] of parts) {
      const parent = inModel(guid, owner);
      if (parent === null) continue;
      objects += 1;
      const links = [], top = `${owner}1`.slice(-18), place = `${owner}2`.slice(-18);
      const documents = own.map(({ id, type, body }) => {
        kinds.add(kindOf(type, body));
        let text = body;
        for (const { property, id: used, at, length } of linksIn(body).toReversed()) {
          if (property === 'm_PrefabInstance' || property === 'm_CorrespondingSourceObject') continue;
          const isOwner = property === 'm_GameObject', sibling = own.some((other) => other.id === used), target = isOwner || sibling ? null : inModel(guid, used);
          if (target !== null) links.push({ object: id, property, target });
          if (!sibling) text = `${text.slice(0, at)}{fileID: ${isOwner ? top : 0}}${text.slice(at + length)}`;
        }
        for (const [, used] of text.replace(SCRIPT, '').matchAll(/guid:\s+([a-f0-9]{32})/g)) if (!used.startsWith('0000000000000000')) files.add(used);
        return `--- !u!${type} &${id}\n${text}`;
      });
      const holder = `--- !u!1 &${top}\nGameObject:\n  m_ObjectHideFlags: 0\n  serializedVersion: 6\n  m_Component:\n${[place, ...own.map(({ id }) => id)].map((id) => `  - component: {fileID: ${id}}\n`).join('')}  m_Layer: 0\n  m_Name: Added\n  m_TagString: Untagged\n  m_IsActive: 1\n`
        + `--- !u!4 &${place}\nTransform:\n  m_ObjectHideFlags: 0\n  m_GameObject: {fileID: ${top}}\n  m_LocalRotation: {x: 0, y: 0, z: 0, w: 1}\n  m_LocalPosition: {x: 0, y: 0, z: 0}\n  m_LocalScale: {x: 1, y: 1, z: 1}\n  m_Children: []\n  m_Father: {fileID: 0}\n`;
      groups.push({ parent, name: 'Added', root: place, onto: true, prefab: `%YAML 1.1\n%TAG !u! tag:unity3d.com,2011:\n${holder}${documents.map((text) => text.replace(/\n*$/, '\n')).join('')}`, links });
    }
    const nameOf = (transform) => unquote(all.get(link(transform.body, 'm_GameObject')?.[1])?.body.match(/^ {2}m_Name: (.*)$/m)?.[1]);
    for (const top of transforms) {
      const parent = key && link(top.body, 'm_Father')?.[1] !== '0' ? null : parentOf(top);
      if (parent === null) continue;
      // The whole branch, so a part keeps its place under empty objects.
      const branch = [top];
      for (const item of branch) {
        if (branch.length > MAX_OBJECTS) { objects = Infinity; return; }
        branch.push(...children.get(item.id) ?? []);
      }
      const own = branch.flatMap(({ body }) => parts.get(link(body, 'm_GameObject')?.[1]) ?? []);
      if (!own.length) continue;
      objects += branch.length;
      if (objects > MAX_OBJECTS) return;
      const kept = new Set([...branch, ...branch.map(({ body }) => all.get(link(body, 'm_GameObject')?.[1])), ...own].filter(Boolean).map(({ id }) => id));
      const links = overrides.filter(item => kept.has(item.object));
      const documents = [...kept].map((id) => {
        const { type, body } = all.get(id);
        if (kindOf(type, body)) kinds.add(kindOf(type, body));
        let text = body;
        for (const { property, id: used, at, length } of linksIn(body).toReversed()) {
          if (kept.has(used) || property === 'm_PrefabInstance' || property === 'm_CorrespondingSourceObject') continue;
          const target = inModel(guid, used);
          if (target !== null && !(id === top.id && property === 'm_Father')) links.push({ object: id, property, target });
          text = `${text.slice(0, at)}{fileID: 0}${text.slice(at + length)}`;
        }
        // Parts that stay behind leave no empty places in the object's list.
        text = text.replace(/^ {2}- component: \{fileID: 0\}\n/gm, '');
        for (const [, used] of text.replace(SCRIPT, '').matchAll(/guid:\s+([a-f0-9]{32})/g)) if (!used.startsWith('0000000000000000')) files.add(used);
        return `--- !u!${type} &${id}\n${text}`;
      });
      groups.push({ parent, name: nameOf(top), root: key ? `${key}/${top.id}` : top.id, prefab: `%YAML 1.1\n%TAG !u! tag:unity3d.com,2011:\n${documents.map((text) => text.replace(/\n*$/, '\n')).join('')}`, links });
    }
  }
}

// Copy only overridden records. Never interpolate arbitrary property paths or script references into the output.
function attached(source, instance, guid, resolve) {
  const parts = new Map(source), links = [];
  for (const item of instance.split(/^    - target: /m).slice(1)) {
    const [, id, owner, path, value, ref] = item.match(/^\{fileID: (-?\d+), guid: ([a-f0-9]{32}),\s*type: \d+\}\n      propertyPath: (.+)\n      value: *(.*)\n      objectReference: \{fileID: (-?\d+)\}/) ?? [];
    const part = parts.get(id);
    if (owner !== guid || !part) continue;
    let body = part.body;
    const axis = path.match(/^(m_LocalScale|m_LocalPosition|m_LocalRotation)\.([xyzw])$/);
    if (axis && part.type === '4' && value && Number.isFinite(Number(value))) {
      body = body.replace(new RegExp(`^(  ${axis[1]}: \\{.*?\\b${axis[2]}: )[^,}]+`, 'm'), (_, start) => start + Number(value));
    } else if (part.type === '1' && path === 'm_Name') {
      body = body.replace(/^  m_Name:.*$/m, () => `  m_Name: ${JSON.stringify(unquote(value))}`);
    } else if (/^(m_Enabled|m_IsActive)$/.test(path) && /^[01]$/.test(value)) {
      body = body.replace(new RegExp(`^  ${path}: .*`, 'm'), `  ${path}: ${value}`);
    } else if (/^(?:m_Sources\.Array\.data\[\d+\]\.sourceTransform|Sources\.source\d+\.SourceTransform|TargetTransform)$/.test(path)) {
      const target = resolve(ref);
      if (target !== null) links.push({ object: id, property: path, target });
    }
    if (part.body !== body) parts.set(id, { ...part, body });
  }
  return { parts, links };
}
