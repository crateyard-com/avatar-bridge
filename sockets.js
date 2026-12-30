// Sockets: places that a bending mesh of the wearer or somebody else follows. Shaders find them by two small black lights, a
// convention that older and newer systems share: the range of the first says what kind it is, and the second lies in front of it.
// So a saved socket becomes plain Unity parts, and its menu item a normal switch.
// Written from the saved settings, the public manual and that convention.

import { parse } from 'yaml';

export const SOCKET = '703106f8586c4f64b5aa39b6b4676684', PLUG = '2d4cd252f8c146639507ecd55bc2b48a';
const RANGE = { hole: 0.41, ring: 0.42 }, FRONT = 0.45, STEP = 0.01;
// How the kind is saved. "Auto" depends on the place: a hand is a ring, and the rest a hole.
const KINDS = [null, 'hole', 'ring', 'auto', 'ring'];

const on = value => !!value && value !== '0';
const list = value => Array.isArray(value) ? value : [];
const text = value => typeof value === 'string' && value.length <= 200 && !/[\x00-\x1f]/.test(value) ? value.trim() : '';
/** The object that holds the lights of a socket, by the number of its component. */
const nameOf = id => `Socket ${id}`;

// Unity turns around Z first, then X, then Y.
function turn({ x = 0, y = 0, z = 0 } = {}) {
  const [a, b, c] = [x, y, z].map(angle => Number(angle) * Math.PI / 360);
  const [sx, sy, sz] = [a, b, c].map(Math.sin), [cx, cy, cz] = [a, b, c].map(Math.cos);
  return { x: cy * sx * cz + sy * cx * sz, y: sy * cx * cz - cy * sx * sz, z: cy * cx * sz - sy * sx * cz, w: cy * cx * cz + sy * sx * sz };
}

const vector = value => `{${Object.entries(value).map(([axis, part]) => `${axis}: ${Number.isFinite(part) ? Number(part.toFixed(7)) : 0}`).join(', ')}}`;

/**
 * Puts the lights of every socket into the objects of one prefab or scene. The component itself goes.
 * @param {Map<string, { id: string, type: string, stripped: boolean, body: string }>} all changed in place
 */
export function placeSockets(all) {
  for (const item of [...all.values()]) {
    if (item.type !== '114' || item.stripped || !item.body.includes(SOCKET)) continue;
    let saved;
    try { saved = Object.values(parse(item.body, { intAsBigInt: true, maxAliasCount: 0 }) ?? {})[0]; } catch { continue; }
    if (saved?.m_Script?.guid !== SOCKET) continue;
    all.delete(item.id);
    const owner = String(saved.m_GameObject?.fileID), numbers = value => Object.fromEntries(Object.entries(value ?? {}).map(([axis, part]) => [axis, Number(part)]));
    const place = [...all.values()].find(({ type, stripped, body }) => type === '4' && !stripped && body.match(/^ {2}m_GameObject: \{fileID: (-?\d+)\}/m)?.[1] === owner);
    if (!place) continue;
    let next = BigInt(item.id.replace('-', '').slice(-15)) * 100n;
    const id = () => { do next += 1n; while (all.has(String(next))); return String(next); };
    const add = (type, body, own = id()) => { all.set(own, { id: own, type, stripped: false, body }); return own; };
    const object = (name, father, position, rotation, active, range) => {
      const [self, spot, light] = [id(), id(), range && id()];
      add('1', `GameObject:\n  m_ObjectHideFlags: 0\n  serializedVersion: 6\n  m_Component:\n${[spot, light].filter(Boolean).map(part => `  - component: {fileID: ${part}}\n`).join('')}  m_Layer: 0\n  m_Name: ${name}\n  m_TagString: Untagged\n  m_IsActive: ${active}\n`, self);
      add('4', `Transform:\n  m_ObjectHideFlags: 0\n  m_GameObject: {fileID: ${self}}\n  m_LocalRotation: ${vector(rotation)}\n  m_LocalPosition: ${vector(position)}\n  m_LocalScale: {x: 1, y: 1, z: 1}\n  m_Children: []\n  m_Father: {fileID: ${father}}\n`, spot);
      if (range) add('108', `Light:\n  m_ObjectHideFlags: 0\n  m_GameObject: {fileID: ${self}}\n  m_Enabled: 1\n  serializedVersion: 10\n  m_Type: 2\n  m_Color: {r: 0, g: 0, b: 0, a: 1}\n  m_Intensity: 1\n  m_Range: ${range}\n  m_Shadows:\n    m_Type: 0\n  m_RenderMode: 2\n`, light);
      adopt(father, spot);
      return spot;
    };
    const adopt = (father, child) => {
      const parent = all.get(father);
      all.set(father, { ...parent, body: parent.body.replace(/^ {2}m_Children:(?: \[\])?\n/m, `  m_Children:\n  - {fileID: ${child}}\n`) });
    };
    const holder = all.get(owner)?.body.match(/^ {2}m_Name: (.*)$/m)?.[1] ?? '';
    let kind = KINDS[Number(saved.addLight)] ?? null;
    if (kind === 'auto') kind = /hand/i.test(`${holder} ${saved.name ?? ''}`) ? 'ring' : 'hole';
    const still = { x: 0, y: 0, z: 0, w: 1 }, zero = { x: 0, y: 0, z: 0 };
    const socket = object(nameOf(item.id), place.id, { ...zero, ...numbers(saved.position) }, turn(numbers(saved.rotation)), on(Number(saved.addMenuItem)) ? 0 : 1);
    if (!kind) continue;
    object('Entrance', socket, zero, still, 1, RANGE[kind]);
    // The arrow of a socket points inward, and this light is on the outside.
    object('Front', socket, { ...zero, z: -STEP }, still, 1, FRONT);
  }
}

/** The menu items of the sockets. What a socket has besides its place and switch is listed. */
export function readSockets({ components, target, resolve }, result) {
  const seen = new Set();
  for (const doc of components) {
    const { data } = doc, guid = data.m_Script?.guid;
    if (guid !== SOCKET && guid !== PLUG) continue;
    const owner = target(doc, data.m_GameObject), report = code => result.unsupported.push({ code, feature: guid === PLUG ? 'SPSPlug' : 'SPSSocket', owner });
    if (guid === PLUG) { report('feature-plug-bending'); continue; }
    const name = nameOf(doc.id);
    if (resolve(doc, data.m_GameObject)?.stripped !== false || seen.has(name)) { report('missing-target'); continue; }
    seen.add(name);
    if (on(data.enableDepthAnimations) && list(data.depthActions2).length) report('option-depth-animations');
    if (on(data.enableActiveAnimation) && list(data.activeActions?.actions).length) report('option-active-animation');
    if (list(data.guidedPathStops).length) report('option-guided-path');
    if (list(data.plugEntryRadiusActions).length || on(data.useRadiusOffset)) report('option-radius');
    if (on(data.enablePlugLengthParameter) || on(data.enablePlugWidthParameter)) report('option-plug-parameters');
    const channels = data.channelSettings;
    if (channels && (!on(channels.useSharedTag) || list(channels.channels).length)) report('option-channels');
    if (!on(data.addMenuItem)) continue;
    result.toggles.push({
      path: ['SPS', text(data.name) || owner || 'Socket'], owner, default: false, saved: false, hold: false, slider: false, sliderDefault: 0,
      // Plugs of the older kind can only follow one at a time.
      exclusive: ['sockets'], exclusiveOffState: false, transition: 0, parameter: text(data.menuGlobalParameter) || null,
      actions: [{ type: 'active', target: name, state: 'on' }],
    });
  }
}
