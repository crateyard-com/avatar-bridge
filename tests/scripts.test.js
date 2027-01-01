import { expect, test } from 'bun:test';
import { createReader } from 'avatar-bridge';

const root = 'a'.repeat(32), script = 'b'.repeat(32), model = 'c'.repeat(32);
const scene = `--- !u!1 &10
GameObject:
  m_Name: Private name
--- !u!137 &20
SkinnedMeshRenderer:
  m_GameObject: {fileID: 10}
`;
const component = (id, guid, body) => `--- !u!114 &${id}
MonoBehaviour:
  m_GameObject: {fileID: 10}
  m_Script: {fileID: 11500000, guid: ${guid}, type: 3}
  m_Name: 
${body}`;
const read = (text, options) => createReader(new Map([[root, scene + text]]), options)({ root, model });

test('an unknown script is described by its settings and what it points at, without any text', () => {
  const body = speed => `  speed: ${speed}
  label: Private text
  skin: {fileID: 20}
  clip: {fileID: 7400000, guid: ${'d'.repeat(32)}, type: 2}
  tint: {r: 1, g: 0, b: 0, a: 1}
  rows:
  - amount: 3
    path: Private/path
`;
  const { scripts } = read(component(30, script, body(2)) + component(31, script, body(5)), { names: new Map([[script, 'TailWagger']]) });
  expect(scripts).toEqual([{
    id: `${script}:11500000`, name: 'TailWagger', assembly: '', count: 2, reasons: [], uses: ['AnimationClip', 'SkinnedMeshRenderer'],
    settings: {
      speed: { type: 'number', values: [2, 5] }, label: { type: 'text' }, skin: { type: 'link to SkinnedMeshRenderer' }, clip: { type: 'link to AnimationClip' },
      tint: { type: 'colour' }, 'rows[].amount': { type: 'number', values: [3] }, 'rows[].path': { type: 'text' },
    },
  }]);
  expect(JSON.stringify(scripts)).not.toContain('Private');
});

test('a rebuilt Dynamic Bone is not listed as an unknown script, and can be only for PC', () => {
  const text = component(30, script, '  m_Root: {fileID: 10}\n  m_Damping: 0.1\n  m_Elasticity: 0.1\n')
    + component(31, 'd'.repeat(32), '  m_Direction: 1\n  m_Center: {x: 0, y: 0, z: 0}\n  m_Bound: 0\n  m_Radius: 0.1\n')
    + component(32, '018c94f1c1f806f449e19a9809861706', '  componentSettings:\n  - component: {fileID: 30}\n    removeOnPC: 0\n    removeOnAndroid: 1\n');
  const result = read(text);
  expect(result.dynamics.bones.map(({ pcOnly }) => pcOnly)).toEqual([true]);
  expect(result.scripts).toBeUndefined();
});

test('components of the game itself are not listed', () => {
  expect(read(component(30, '2a2c05204084d904aa4945ccff20d8e5', '  pull: 0.2\n')).scripts).toBeUndefined();
});

test('a PhysBone that is only for PC is marked, editor tools are passed over, and known scripts have a name', () => {
  const remover = '018c94f1c1f806f449e19a9809861706', chain = (id) => component(id, '2a2c05204084d904aa4945ccff20d8e5', '  integrationType: 0\n  multiChildType: 0\n  pull: 0.2\n  spring: 0.2\n');
  const rule = (id, android, pc = 0) => `  - component: {fileID: ${id}}\n    removeOnPC: ${pc}\n    removeOnAndroid: ${android}\n`;
  const tools = component(40, '04745580e9f923e4594936c3c4bca9c1', '  ndmfPhase: 2\n') + component(41, '7295bd34fd3ed2d43a44ce3eb08bec9d', '');
  const marked = read(chain(30) + chain(31) + component(32, remover, `  componentSettings:\n${rule(30, 1)}${rule(31, 0)}`) + tools);
  expect(marked.dynamics.bones.map(({ pcOnly }) => pcOnly)).toEqual([true, undefined]);
  expect(marked.scripts).toBeUndefined();
  // What is not done is still listed: leaving one out on PC, and a script nothing here does.
  const { scripts } = read(chain(30) + component(32, remover, `  componentSettings:\n${rule(30, 0, 1)}`) + component(33, 'f74eb3e516efff9469dc1d3562cf1f3a', ''));
  expect(scripts.map(({ name }) => name)).toEqual(['PlatformComponentRemover', 'NetworkIDAssigner']);
});

test('of a tool that is read setting by setting, only what could not be read is listed, with the reason', () => {
  const part = (id, type, data) => `    - rid: ${id}\n      type: {class: ${type}, ns: VF.Model, asm: VRCFury}\n      data:\n        ${data}\n`;
  const { scripts } = read(component(30, 'd9e94e501a2d4c95bff3d5601013d923', `  config:
    features:
    - rid: 1
    - rid: 2
  references:
    version: 2
    RefIds:
${part(1, 'SomethingNew', 'strength: 4')}${part(2, 'Toggle', 'name: Hat')}`));
  expect(scripts.map(({ id, reasons, settings }) => ({ id, reasons, settings }))).toEqual([
    { id: 'VRCFury:SomethingNew', reasons: ['feature-something-new'], settings: { strength: { type: 'number', values: [4] } } },
  ]);
});
