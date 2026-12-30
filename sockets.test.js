import { expect, test } from 'bun:test';
import { readAddedObjects } from './additions.js';
import { readAvatar } from './index.js';

const root = 'a'.repeat(32), model = 'c'.repeat(32), BONE = '4242';
const socket = (id, owner, { kind = 1, menu = 1, name = '', more = '' } = {}) => `--- !u!114 &${id}
MonoBehaviour:
  m_GameObject: {fileID: ${owner}}
  m_Enabled: 1
  m_Script: {fileID: 11500000, guid: 703106f8586c4f64b5aa39b6b4676684, type: 3}
  name: ${name}
  addLight: ${kind}
  position: {x: 0, y: 0.5, z: 0}
  rotation: {x: 90, y: 0, z: 0}
  addMenuItem: ${menu}
${more}`;
const holder = (id, name, components, father = 9) => `--- !u!1 &${id}
GameObject:
  m_Component:
  - component: {fileID: ${id}0}
${components.map(part => `  - component: {fileID: ${part}}\n`).join('')}  m_Name: ${name}
  m_IsActive: 1
--- !u!4 &${id}0
Transform:
  m_GameObject: {fileID: ${id}}
  m_LocalPosition: {x: 0, y: 0, z: 0}
  m_Children: []
  m_Father: {fileID: ${father}}
`;
const bone = `--- !u!4 &9 stripped\nTransform:\n  m_CorrespondingSourceObject: {fileID: ${BONE}, guid: ${model}, type: 3}\n  m_PrefabInstance: {fileID: 8}\n`;
const read = text => ({ ...readAvatar({ files: new Map([[root, text]]), root, model }), ...readAddedObjects([{ guid: root, text }], model) });

test('a socket keeps its place on the bone as two marker lights, and starts off when it has a menu item', () => {
  const { groups: [group], features, scripts } = read(bone + holder(3, 'Hips spot', [70]) + socket(70, 3, { name: 'Front' }));
  expect(group).toMatchObject({ parent: `@id:${BONE}`, name: 'Hips spot' });
  expect(group.prefab).not.toContain('703106f8');
  expect(group.prefab).toMatch(/m_Name: Socket 70\n {2}m_TagString: Untagged\n {2}m_IsActive: 0/);
  expect(group.prefab).toContain('m_LocalRotation: {x: 0.7071068, y: 0, z: 0, w: 0.7071068}\n  m_LocalPosition: {x: 0, y: 0.5, z: 0}');
  expect([...group.prefab.matchAll(/m_Range: (.+)/g)].map(([, range]) => range).sort()).toEqual(['0.41', '0.45']);
  expect(features.toggles).toMatchObject([{ path: ['SPS', 'Front'], default: false, actions: [{ type: 'active', target: 'Socket 70', state: 'on' }] }]);
  expect(scripts).toBeUndefined();
  // Every link in the made prefab leads to something in it.
  const ids = new Set([...group.prefab.matchAll(/^--- !u!\d+ &(-?\d+)/gm)].map(([, id]) => id));
  for (const [, id] of group.prefab.matchAll(/(?:component|m_GameObject|  -): \{fileID: (-?\d+)\}/g)) expect(ids.has(id)).toBe(true);
});

test('sockets are rings on hands, can go without a menu, and share one switch group', () => {
  const { groups, features } = read(bone + holder(3, 'Left Hand', [70]) + socket(70, 3, { kind: 3 }) + holder(4, 'Belt', [71]) + socket(71, 4, { kind: 3, menu: 0 }) + holder(5, 'Mouth', [72]) + socket(72, 5));
  expect(groups.map(({ prefab }) => /m_Range: (0\.4[12])/.exec(prefab)[1])).toEqual(['0.42', '0.41', '0.41']);
  expect(groups[1].prefab).toMatch(/m_Name: Socket 71\n.*\n {2}m_IsActive: 1/);
  expect(features.toggles.map(({ path, exclusive }) => [path[1], ...exclusive])).toEqual([['Left Hand', 'sockets'], ['Mouth', 'sockets']]);
});

test('what a socket does besides that is listed, and so is a plug', () => {
  const plug = '--- !u!114 &80\nMonoBehaviour:\n  m_GameObject: {fileID: 3}\n  m_Script: {fileID: 11500000, guid: 2d4cd252f8c146639507ecd55bc2b48a, type: 3}\n  length: 0\n';
  const { scripts } = read(bone + holder(3, 'Spot', [70, 80]) + socket(70, 3, { more: '  guidedPathStops:\n  - x: 1\n  channelSettings:\n    useSharedTag: 0\n    channels: []\n' }) + plug);
  expect(scripts.map(({ id, reasons }) => [id, reasons])).toEqual([['VRCFury:SPSSocket', ['option-channels', 'option-guided-path']], ['VRCFury:SPSPlug', ['feature-plug-bending']]]);
});
