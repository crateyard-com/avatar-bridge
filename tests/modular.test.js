import { expect, test } from 'bun:test';
import { readAvatar } from 'avatar-bridge';

const root = 'a'.repeat(32), model = 'c'.repeat(32), outfit = 'e'.repeat(32), shared = 'd'.repeat(32);
const SCRIPT = {
  item: '3b29d45007c5493d926d2cd45a489529', installer: '7ef83cb0c23d4d7c9d41021e544a1978', toggle: 'a162bb8ec7e24a5abcf457887f1df3fa', shape: '2db441f589c3407bb6fb5f02ff8ab541',
  parameters: '71a96d4ea0c344f39e277d82035bf9bd', animator: '1bb122659f724ebf85fe095ac02dc339', armature: '2df373bf91cf30b4bbd495e11cb1a2ec', proxy: '42581d8044b64899834d3d515ab3a144',
  sync: '6fd7cab7d93b403280f2f9da978d8a4f', blocker: 'a5bf908a199a4648845ebe2fd3b5a4bd', swap: 'b259b73280ead4e4fbbdafc5e29175d1', motion: '229dd561ca024a6588e388160921a70f',
  scale: '09a660aa9d4e47d992adcac5a05dd808', head: '33dac8cfeaeb4c399ddd90597f849f70', fixed: '0e2d9f1d69e34b92a96e6cc162770fad',
};
// An object and its place: number, name, parent's number, children's numbers. Its transform has the number plus 1000.
const object = (id, name, father = 0, children = [], active = 1) => `--- !u!1 &${id}
GameObject:
  m_Name: ${name}
  m_IsActive: ${active}
--- !u!4 &${id + 1000}
Transform:
  m_GameObject: {fileID: ${id}}
  m_Children:${children.length ? children.map(child => `\n  - {fileID: ${child + 1000}}`).join('') : ' []'}
  m_Father: {fileID: ${father ? father + 1000 : 0}}
`;
let next = 5000;
const part = (kind, owner, body, id = next++) => `--- !u!114 &${id}
MonoBehaviour:
  m_GameObject: {fileID: ${owner}}
  m_Enabled: 1
  m_Script: {fileID: 11500000, guid: ${SCRIPT[kind]}, type: 3}
${body}`;
const item = (owner, { type = 102, name = '', value = 1, automatic = 1, isDefault = 0 } = {}) => part('item', owner, `  Control:
    type: ${type}
    parameter:
      name: ${name}
    value: ${value}
  MenuSource: 1
  isSynced: 1
  isSaved: 1
  isDefault: ${isDefault}
  automaticValue: ${automatic}
`);
const to = id => `{fileID: ${id}}`;
const toggle = (owner, rows, inverted = 0) => part('toggle', owner, `  m_inverted: ${inverted}
  m_objects:${rows.map(([id, active]) => `\n  - Object:\n      referencePath: \n      targetObject: ${to(id)}\n    Active: ${active}`).join('')}
`);
const shape = (owner, id, name, value, type = 1) => part('shape', owner, `  m_inverted: 0
  m_shapes:
  - Object:
      referencePath: 
      targetObject: ${to(id)}
    ShapeName: ${name}
    ChangeType: ${type}
    Value: ${value}
`);
const read = (text, more = {}, options = {}) => readAvatar({ files: new Map([[root, text], ...Object.entries(more)]), root, model, ...options });
const installer = owner => part('installer', owner, '  menuToAppend: {fileID: 0}\n  installTargetMenu: {fileID: 0}\n');
// { "Coat=1": "Coat on, Shirt off" }
const table = ({ states }) => Object.fromEntries(states.map(({ when, actions }) => [
  when.map(({ parameter, value }) => `${parameter}=${value}`).join(' '), actions.map(({ target, state, shape: name, value, original }) => (target ? `${target} ${state}` : `${name} ${original ? 'as it was' : value}`)).join(', '),
]));

test('menu items that share a parameter become one choice, where every value has its own complete result', () => {
  const { features } = read(object(1, 'Avatar', 0, [2, 5, 6]) + object(2, 'Clothes', 1, [3, 4]) + object(3, 'Coat item', 2) + object(4, 'Dress item', 2) + object(5, 'Coat', 1) + object(6, 'Dress', 1, [], 0)
    + installer(2) + item(2, { type: 103 }) + item(3, { name: 'Outfit', isDefault: 1 }) + item(4, { name: 'Outfit' })
    + toggle(3, [[5, 1], [6, 0]]) + toggle(4, [[5, 0], [6, 1]]));
  expect(features.menu.map(({ folders, name, parameter, value }) => [folders.join('/'), name, parameter, value])).toEqual([['Clothes', 'Coat item', 'Outfit', 1], ['Clothes', 'Dress item', 'Outfit', 2]]);
  expect(features.parameters).toEqual([{ name: 'Outfit', type: 'int', default: 1, saved: true, synced: true }]);
  expect(features.reactions).toHaveLength(1);
  expect(table(features.reactions[0])).toEqual({ 'Outfit=0': 'Coat on, Dress off', 'Outfit=1': 'Coat on, Dress off', 'Outfit=2': 'Coat off, Dress on' });
  expect(features.reactions[0].states.map(({ start }) => start)).toEqual([false, true, false]);
});

test('a change on clothes follows the menu item that shows the clothes, also over two steps', () => {
  const { features } = read(object(1, 'Avatar', 0, [2, 3, 4, 5]) + object(2, 'Coat item', 1) + object(3, 'Coat', 1, [], 0) + object(4, 'Belt', 1, [], 0) + object(5, 'Body', 1)
    + installer(2) + item(2) + toggle(2, [[3, 1]]) + toggle(3, [[4, 1]]) + shape(4, 5, 'Waist', 60) + shape(3, 5, 'Arms', 0, 0));
  expect(table(features.reactions[0])).toEqual({ 'Item/1=0': 'Coat off, Belt off, Arms as it was, Waist as it was', 'Item/1=1': 'Coat on, Belt on, Arms 100, Waist 60' });
});

test('an inverted change is there while its item is off, and the last one in the tree wins', () => {
  const { features } = read(object(1, 'Avatar', 0, [2, 3, 4]) + object(2, 'One', 1) + object(3, 'Two', 1) + object(4, 'Hat', 1)
    + installer(2) + installer(3) + item(2, { name: 'A' }) + item(3, { name: 'B' }) + toggle(2, [[4, 0]], 1) + toggle(3, [[4, 1]]));
  expect(table(features.reactions[0])).toEqual({ 'A=0 B=0': 'Hat off', 'A=0 B=1': 'Hat on', 'A=1 B=0': 'Hat on', 'A=1 B=1': 'Hat on' });
});

test('a change on clothes that no menu item shows goes with their object', () => {
  const { features } = read(object(1, 'Avatar', 0, [3, 5]) + object(3, 'Coat', 1) + object(5, 'Body', 1) + shape(3, 5, 'Waist', 60));
  expect(features.follows).toEqual([{ inverted: false, actions: [{ type: 'blendShape', renderer: 'Body', shape: 'Waist', value: 60 }], objects: ['Coat', 'Avatar'] }]);
  expect(table(features.reactions[0])).toEqual({ '': 'Waist 60' });
});

test('two settings that keep undoing each other still end', () => {
  const { features } = read(object(1, 'Avatar', 0, [2, 3]) + object(2, 'A', 1) + object(3, 'B', 1) + toggle(2, [[3, 0]]) + toggle(3, [[2, 0]]));
  expect(features.reactions).toHaveLength(1);
});

test('changes an outer prefab makes inside a setting are used, and its menu lands where the instance is', () => {
  const inner = object(10, 'Gadget', 0, [11]) + object(11, 'Part', 10)
    + part('armature', 11, '  mergeTarget:\n    referencePath: \n    targetObject: {fileID: 0}\n  prefix: \n  suffix: \n', 77) + installer(10) + item(10, { name: 'Glow' });
  const change = (path, value) => `    - target: {fileID: 77, guid: ${outfit}, type: 3}\n      propertyPath: ${path}\n      value: ${value}\n      objectReference: {fileID: 0}\n`;
  const { features, warnings } = read(`${object(1, 'Avatar')}--- !u!1001 &50
PrefabInstance:
  m_Modification:
    m_TransformParent: {fileID: 1001}
    m_Modifications:
${change('mergeTarget.referencePath', 'Armature/Hips')}${change('suffix', '_coat')}  m_SourcePrefab: {fileID: 100100000, guid: ${outfit}, type: 3}
`, { [outfit]: inner });
  expect(warnings).toEqual([]);
  expect(features.links[0]).toMatchObject({ prop: 'Part', recursive: true, removeSuffix: '_coat', targets: [{ path: 'Armature/Hips' }, { to: 'Hips' }] });
  expect(features.menu.map(({ name }) => name)).toEqual(['Gadget']);
});

test('renamed parameters are renamed for the menu and for the animations inside', () => {
  const entry = (name, more) => `  - nameOrPrefix: ${name}\n    remapTo: ${more.to ?? ''}\n    internalParameter: ${more.internal ?? 0}\n    isPrefix: 0\n    syncType: ${more.type ?? 3}\n    localOnly: 0\n    defaultValue: 1\n    saved: 1\n    hasExplicitDefaultValue: 1\n`;
  const { features } = read(object(1, 'Avatar', 0, [2, 3]) + object(2, 'Pen', 1) + object(3, 'Lamp', 1)
    + part('parameters', 2, `  parameters:\n${entry('On', { to: 'Pen/On' })}${entry('Draw', { internal: 1 })}`) + part('parameters', 3, `  parameters:\n${entry('Draw', { internal: 1 })}`)
    + installer(2) + item(2, { name: 'On' }) + part('animator', 2, `  animator: {fileID: 9100000, guid: ${shared}, type: 2}\n  layerType: 5\n  pathMode: 0\n  layerPriority: 0\n`));
  expect(features.controllers[0]).toMatchObject({ owner: 'Pen', controllers: [{ ref: { guid: shared, fileID: '9100000' }, layer: 'FX' }], renames: [{ from: 'On', to: 'Pen/On' }, { from: 'Draw', to: 'Draw/0' }] });
  expect(features.menu[0].parameter).toBe('Pen/On');
  expect(features.parameters.map(({ name, default: value }) => [name, value])).toEqual([['Pen/On', 1], ['Draw/0', 1], ['Draw/1', 1]]);
});

test('parts of clothing with a file of its own can be named, and what is not rebuilt is listed', () => {
  const coat = 'f'.repeat(32);
  const { features, scripts } = read(`${object(1, 'Avatar')}--- !u!1 &30 stripped
GameObject:
  m_CorrespondingSourceObject: {fileID: 1234567890123456789, guid: ${coat}, type: 3}
${part('sync', 30, '  Bindings:\n  - ReferenceMesh:\n      referencePath: Body\n      targetObject: {fileID: 0}\n    Blendshape: Big\n    LocalBlendshape: Large\n')}${part('fixed', 1, '')}`, {}, { models: [coat] });
  expect(features.links).toEqual([{ type: 'blendshape', owner: `@id:${coat}/1234567890123456789`, base: 'Body', renderers: [`@id:${coat}/1234567890123456789`], includeAll: false, exactMatch: true, pairs: [{ from: 'Big', to: 'Large' }] }]);
  expect(scripts.map(({ id, reasons }) => [id, reasons])).toEqual([['ModularAvatar:WorldFixedObject', ['feature-world-fixed-object']]]);
});

test('a material swap is a choice for every part that wears the material, or only for those under one object', () => {
  const [red, blue, green] = ['1', '2', '3'].map(digit => digit.repeat(32)), ref = guid => `{fileID: 2100000, guid: ${guid}, type: 2}`;
  const swap = (owner, material, root = 0) => part('swap', owner, `  m_inverted: 0\n  m_root:\n    referencePath: \n    targetObject: ${to(root)}\n  m_swaps:\n  - From: ${ref(red)}\n    To: ${ref(material)}\n`);
  const { features } = read(object(1, 'Avatar', 0, [2, 5]) + object(2, 'Colours', 1, [3, 4]) + object(3, 'Blue', 2) + object(4, 'Green', 2) + object(5, 'Coat', 1)
    + installer(2) + part('item', 2, '  Control:\n    type: 103\n  MenuSource: 1\n') + item(3, { name: 'Colour' }) + item(4, { name: 'Colour' }) + swap(3, blue) + swap(4, green) + swap(5, green, 5));
  const [choice, always] = features.reactions;
  expect(choice.states.map(({ when, actions }) => [when[0].value, actions.map(({ type, target, from, material, original }) => [type, target, from.guid, original ? 'as it was' : material.guid])])).toEqual([
    [0, [['swap', '', red, 'as it was']]], [1, [['swap', '', red, blue]]], [2, [['swap', '', red, green]]],
  ]);
  expect(always.states).toMatchObject([{ when: [], start: true, actions: [{ type: 'swap', target: 'Coat', material: { guid: green } }] }]);
});

test('a changed GUID needs the exact serialized component identity to recover a bone scale', () => {
  const scene = object(1, 'Avatar', 0, [2]) + object(2, 'Sleeve', 1)
    + part('scale', 2, '  m_EditorClassIdentifier: nadena.dev.modular-avatar.core::nadena.dev.modular_avatar.core.ModularAvatarScaleAdjuster\n  m_Scale: {x: 1.2, y: 1, z: 0.8}\n').replace(SCRIPT.scale, shared);
  const recovered = read(scene);
  expect(recovered.features.scales).toEqual([{ target: 'Sleeve', x: 1.2, y: 1, z: 0.8 }]);
  expect(recovered.scripts).toBeUndefined();
  const unrelated = read(scene.replace('nadena.dev.modular-avatar.core::', 'Other::'));
  expect(unrelated.features).toBeUndefined();
  expect(unrelated.scripts[0].id).toBe(`${shared}:11500000`);
});

test('merged motions go below added controllers, and bone sizes, blockers and head parts are named', () => {
  const { features } = read(object(1, 'Avatar', 0, [2, 3]) + object(2, 'Hat', 1) + object(3, 'Coat_Arm', 1)
    + part('animator', 2, `  animator: {fileID: 9100000, guid: ${shared}, type: 2}\n  layerType: 5\n  pathMode: 0\n  layerPriority: -5\n`)
    + part('motion', 2, `  BlendTree: {fileID: 20600000, guid: ${outfit}, type: 2}\n  PathMode: 1\n`)
    + part('scale', 3, '  m_Scale: {x: 1.2, y: 1, z: 0.8}\n') + part('scale', 2, '  m_Scale: {x: 1, y: 1, z: 1}\n') + part('blocker', 2, '') + part('head', 2, ''));
  expect(features.controllers.map(({ owner, controllers: [{ ref, layer, motion }] }) => [owner, ref.guid, layer, motion])).toEqual([['', outfit, 'FX', true], ['Hat', shared, 'FX', undefined]]);
  expect(features).toMatchObject({ scales: [{ target: 'Coat_Arm', x: 1.2, y: 1, z: 0.8 }], blockers: ['Hat'], headVisible: ['Hat'], unsupported: [] });
});

test('menu items and the submenus leading to them keep their pictures', () => {
  const picture = digit => `{fileID: 2800000, guid: ${digit.repeat(32)}, type: 3}`;
  const pictured = (owner, digit, options) => item(owner, options).replace('    parameter:', `    icon: ${picture(digit)}\n    parameter:`);
  const { features } = read(object(1, 'Avatar', 0, [2]) + object(2, 'Clothes', 1, [3, 4]) + object(3, 'Coat item', 2) + object(4, 'Dress item', 2)
    + installer(2) + pictured(2, '1', { type: 103 }) + pictured(3, '2', { name: 'Coat' }) + item(4, { name: 'Dress' }));
  const ref = digit => ({ guid: digit.repeat(32), fileID: '2800000' });
  expect(features.menu[0]).toMatchObject({ folders: ['Clothes'], folderIcons: [ref('1')], icon: ref('2') });
  expect(features.menu[1].folderIcons).toEqual([ref('1')]);
  expect(features.menu[1].icon).toBeUndefined();
});
