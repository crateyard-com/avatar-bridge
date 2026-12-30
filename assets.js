/**
 * Copies the menus, controllers and animations of an avatar as they are, instead of rebuilding them. They are data, so
 * nothing in them runs: only Unity's own animation objects and the VRChat parts listed here pass. Everything else in the text is
 * kept as it was written, which is what keeps timings, curves and blending the same.
 */

import sdk from './sdk-files.json';
import { classId } from './text.js';

const SDK_FILES = new Set(sdk.files), DEAD = new Set(sdk.dead);

const scripts = (guid, space, names) => names.map((name) => [`${guid}:${classId(space + name)}`, name]);

const SDK3 = '67cc4cb7839cd3741b63733d5adf0442';
const STATE_PARTS = ['AvatarParameterDriver', 'AnimatorTrackingControl', 'AnimatorLayerControl', 'AnimatorLocomotionControl', 'AnimatorTemporaryPoseSpace', 'AnimatorFaceTrackingBlendshapesSet', 'PlayableLayerControl', 'AnimatorPlayAudio'];
const IN_STATES = new Map(scripts(SDK3, 'VRC.SDK3.Avatars.Components', STATE_PARTS.map((name) => `VRC${name}`)));
const AS_FILES = new Map(scripts(SDK3, 'VRC.SDK3.Avatars.ScriptableObjects', ['VRCExpressionsMenu', 'VRCExpressionParameters']));

// What each kind of file may hold, and the object that stands for the file.
const KINDS = {
  controller: { types: new Set(['91', '1101', '1102', '1107', '1109', '206', '114']), main: '9100000', scripts: IN_STATES },
  overridecontroller: { types: new Set(['221']), main: '22100000' },
  anim: { types: new Set(['74']), main: '7400000' },
  mask: { types: new Set(['319']), main: '31900000' },
  // A blend tree can be a file of its own too.
  blendtree: { types: new Set(['206']), main: '20600000' },
  asset: { types: new Set(['114', '206']), main: '11400000', scripts: AS_FILES },
  mat: { types: new Set(['21']), main: '2100000' },
};
const MAX_FILES = 3000, MAX_TEXT = 48 * 1024 * 1024;

const HEADER = /^--- !u!(\d+) &(-?\d{1,20})$/;
// Unity breaks a long line at a space, also inside a link.
const SCRIPT = /^ {2}m_Script:\s+\{fileID:\s+(-?\d{1,20}),\s+guid:\s+([a-f0-9]{32}),\s+type:\s+3\}$/gm;
const LINK = /\{fileID:\s+(-?\d{1,20}),\s+guid:\s+([a-f0-9]{32}),\s+type:\s+\d+\}/g;
const SCRIPT_OR_LINK = new RegExp(`${SCRIPT.source}|${LINK.source}`, 'gm');
const EVENTS = /^ {2}m_Events:\n(?: {2}[- ] .*\n)+/gm;
const NOTHING = '{fileID: 0}';

const isBuiltIn = (guid) => guid.startsWith('0000000000000000');

const DESCRIPTOR = `${classId('VRC.SDK3.Avatars.ComponentsVRCAvatarDescriptor')}:${SDK3}`;
const LAYERS = ['baseAnimationLayers', 'specialAnimationLayers'];
const linkIn = (text = '') => {
  const [found] = text.matchAll(LINK);
  return found && !isBuiltIn(found[2]) ? found[2] : null;
};

/**
 * The files an avatar names itself: a controller and mask for each of VRChat's layers, the menu and its parameters.
 * @param {{ guid: string, text: string }[]} containers the prefabs and scenes of this avatar, the outermost first
 * @returns {{ layers: { special: boolean, type: number, controller: string | null, mask: string | null }[], menu: string | null, parameters: string | null } | null}
 *   null without exactly one avatar. A layer VRChat fills in itself is left out.
 */
export function readAvatarLayers(containers) {
  const found = [];
  for (const { guid, text } of containers) {
    for (const part of text.replaceAll('\r\n', '\n').split(/\n(?=--- !u!)/)) {
      const [header] = part.split('\n', 1), [script] = part.matchAll(SCRIPT);
      if (script && `${script[1]}:${script[2]}` === DESCRIPTOR) found.push({ guid, id: header.match(HEADER)?.[2], part });
    }
  }
  if (found.length !== 1 || !found[0].id) return null;
  const [{ guid, id, part }] = found;
  // What prefabs further out change. The outermost comes last, because it wins.
  const changes = new Map();
  const CHANGE = new RegExp(`- target:\\s+\\{fileID:\\s+${id},\\s+guid:\\s+${guid},\\s+type:\\s+\\d+\\}\\s+propertyPath:\\s+(\\S+)\\s+value:[ \\t]*([^\\n]*)\\n\\s+objectReference:\\s+(\\{[^}]*\\})`, 'g');
  for (const { text } of containers.toReversed()) {
    for (const [, path, value, link] of text.replaceAll('\r\n', '\n').matchAll(CHANGE)) changes.set(path, { value: value.trim(), link });
  }
  const field = (name) => (changes.has(name) ? linkIn(changes.get(name).link) : linkIn(part.match(new RegExp(`^  ${name}:\\s+\\{[^}]*\\}`, 'm'))?.[0]));
  const flag = (name) => (changes.get(name)?.value ?? part.match(new RegExp(`^  ${name}: (\\d)`, 'm'))?.[1]) === '1';
  const layers = [];
  for (const list of flag('customizeAnimationLayers') ? LAYERS : []) {
    const items = part.match(new RegExp(`^  ${list}:\\n((?:  [- ] .*\\n?)+)`, 'm'))?.[1].split(/^(?= {2}- )/m) ?? [];
    for (const [index, item] of items.entries()) {
      const changed = (name) => changes.get(`${list}.Array.data[${index}].${name}`);
      const number = (name) => Number(changed(name)?.value ?? item.match(new RegExp(`^  [- ] ${name}: (\\d+)`, 'm'))?.[1]);
      const link = (name) => linkIn(changed(name)?.link ?? item.match(new RegExp(`^  [- ] ${name}:\\s+\\{[^}]*\\}`, 'm'))?.[0]);
      if (number('isDefault') === 1) continue;
      const controller = link('animatorController');
      if (controller) layers.push({ special: list === LAYERS[1], type: number('type'), controller, mask: link('mask') });
    }
  }
  const custom = flag('customExpressions');
  return { layers, menu: custom ? field('expressionsMenu') : null, parameters: custom ? field('expressionParameters') : null };
}

/** The ids of what the file uses. Unity leaves deleted states and parts behind in a file, with nothing that leads to them. */
function idsInUse(parts, main) {
  const texts = new Map(parts.map((part) => [part.slice(0, part.indexOf('\n')).match(HEADER)?.[2], part]));
  const used = new Set(texts.has(main) ? [main] : texts.keys());
  for (const id of used) for (const [, next] of texts.get(id).matchAll(/\{fileID: (-?\d+)\}/g)) if (texts.has(next)) used.add(next);
  return used;
}

/** The objects of one file that may pass and the ids of those in use, or null when the text is not what Unity writes. */
function cleanObjects(text, kind, lost) {
  const [, ...parts] = `\n${text.replaceAll('\r\n', '\n').replace(/\n$/, '')}`.split(/\n(?=---)/);
  const kept = [], removed = new Set(), ids = new Set(), used = idsInUse(parts, kind.main);
  for (const part of parts) {
    const end = part.indexOf('\n');
    const header = part.slice(0, end).match(HEADER);
    if (!header || ids.has(header[2])) return null;
    const [, type, id] = header;
    ids.add(id);
    let allowed = kind.types.has(type);
    if (!allowed && used.has(id)) lost.add('animation-part');
    if (allowed && type === '114') {
      const found = [...part.matchAll(SCRIPT)];
      allowed = found.length === 1 && Boolean(kind.scripts?.has(`${found[0][2]}:${found[0][1]}`));
      if (!allowed && used.has(id) && !DEAD.has(found[0]?.[2])) lost.add('animation-script');
    }
    if (allowed) kept.push({ inUse: used.has(id), text: `${part}\n` });
    else removed.add(id);
  }
  if (!removed.size) return kept;
  // An empty entry in a list of state parts is an error in Unity, so the entry goes too.
  return kept.map((part) => ({ ...part, text: part.text
    .replace(/^ *- \{fileID: (-?\d+)\}\n/gm, (line, id) => (removed.has(id) ? '' : line))
    .replace(/^( *m_StateMachineBehaviours:)\n(?! *- )/gm, '$1 []\n')
    .replace(/\{fileID: (-?\d+)\}/g, (link, id) => (removed.has(id) ? NOTHING : link)) }));
}

/**
 * @param {object} input
 * @param {string[]} input.start guids of the files the avatar names itself
 * @param {(guid: string) => Promise<{ name: string, extension: string, text: string } | null>} input.open null when not in the package
 * @param {(guid: string) => string} input.rename the new guid, so a package can never replace a file that is already in the project
 * @param {(guid: string) => boolean} [input.keep] files with an own way into the avatar, such as pictures and sounds
 * @param {(guid: string) => boolean} [input.installed] shaders the project already has, so materials keep their link to them
 * @returns {Promise<{ files: { guid: string, from: string, name: string, extension: string, main: string, text: string }[], links: string[], sdk: string[], lost: string[] }>}
 *   links are the guids for which keep said yes, sdk the ones that come with the SDK, which keep their guid
 */
export async function copyBehaviourAssets({ start, open, rename, keep = () => false, installed = () => false }) {
  const wanted = new Set(start), cleaned = new Map(), links = new Set(), lost = new Set();
  // What each file really uses, and the files that are not there or cannot be read.
  const uses = new Map(), missing = new Map();
  let size = 0;
  for (const guid of wanted) {
    if (isBuiltIn(guid)) continue;
    if (keep(guid)) {
      links.add(guid);
      continue;
    }
    const file = await open(guid), kind = Object.hasOwn(KINDS, file?.extension ?? '') ? KINDS[file.extension] : null;
    if (!kind) {
      if (SDK_FILES.has(guid)) links.add(guid);
      else if (!DEAD.has(guid)) missing.set(guid, 'animation-missing');
      continue;
    }
    size += file.text.length;
    if (size > MAX_TEXT || cleaned.size >= MAX_FILES) return { files: [], links: [], sdk: [], lost: ['reader-limit'] };
    const objects = file.text.startsWith('%YAML') ? cleanObjects(file.text, kind, lost) : null;
    if (!objects?.length) {
      missing.set(guid, 'animation-unreadable');
      continue;
    }
    const linked = new Set();
    uses.set(guid, linked);
    for (const object of objects) {
      // Events call a function of a script by name. VRChat ignores them.
      object.text = object.text.replace(EVENTS, '  m_Events: []\n');
      for (const [, , used] of object.text.replace(SCRIPT, '').matchAll(LINK)) {
        // A shader is a program and never comes along. The caller gives a material one that is installed.
        if (file.extension === 'mat' && !keep(used)) continue;
        wanted.add(used);
        if (object.inUse) linked.add(used);
      }
    }
    cleaned.set(guid, { ...file, main: kind.main, text: objects.map((object) => object.text).join('') });
  }
  const inUse = new Set(start);
  for (const guid of inUse) {
    if (missing.has(guid)) lost.add(missing.get(guid));
    for (const next of uses.get(guid) ?? []) inUse.add(next);
  }
  // A changed copy of an SDK file is the avatar's own. Without a copy, the SDK has the original.
  const isSdk = (guid) => SDK_FILES.has(guid) && !cleaned.has(guid);
  const relink = (link, guid) => {
    if (isBuiltIn(guid) || isSdk(guid) || installed(guid)) return link;
    return cleaned.has(guid) || links.has(guid) ? link.replace(guid, rename(guid)) : NOTHING;
  };
  const files = [...cleaned].map(([guid, { name, extension, main, text }]) => ({
    guid: rename(guid), from: guid, name, extension, main,
    text: `%YAML 1.1\n%TAG !u! tag:unity3d.com,2011:\n${text.replace(SCRIPT_OR_LINK, (...found) => (found[4] ? relink(found[0], found[4]) : found[0]))}`,
  }));
  return { files, links: [...links].filter((guid) => !isSdk(guid)), sdk: [...links].filter(isSdk), lost: [...lost] };
}
