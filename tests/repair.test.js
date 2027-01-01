import { afterEach, beforeEach, expect, test } from 'bun:test';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { createReader } from 'avatar-bridge';
import { main, repair } from '../cli/repair.js';

const SDK = '67cc4cb7839cd3741b63733d5adf0442';
const guid = digit => digit.repeat(32);
const FX = guid('1'), MENU = guid('2'), PARAMETERS = guid('3'), OFF = guid('4'), ON = guid('5'), DEAD = guid('d'), AVATAR = guid('a');
const PREFAB = 'Assets/Avatar/Hero.prefab';
const yaml = (...objects) => `%YAML 1.1\n%TAG !u! tag:unity3d.com,2011:\n${objects.join('')}`;
const object = (type, id, name, body) => `--- !u!${type} &${id}\n${name}:\n${body}\n`;
const link = (to, id = '11400000') => `{fileID: ${id}, guid: ${to}, type: 2}`;

let project;
const at = path => join(project, path);
const read = path => readFileSync(at(path), 'utf8');
function put(path, text, id) {
  mkdirSync(dirname(at(path)), { recursive: true });
  writeFileSync(at(path), text);
  if (id) writeFileSync(at(`${path}.meta`), `fileFormatVersion: 2\nguid: ${id}\n`);
}

beforeEach(() => {
  project = mkdtempSync(join(tmpdir(), 'repair-'));
  put('Packages/com.vrchat.avatars/VRCSDK3A.dll', '', SDK);
});
afterEach(() => { rmSync(project, { recursive: true, force: true }); });

const avatar = (menu, parameters, extra = '') => yaml(object(114, '11', 'MonoBehaviour', `  m_Script: {fileID: 542108242, guid: ${SDK}, type: 3}
  m_Name: Untouched
  customExpressions: 1
  customizeAnimationLayers: 1
  expressionsMenu: ${link(menu)}
  expressionParameters: ${link(parameters)}
  baseAnimationLayers:
  - type: 5
    isDefault: 0
    animatorController: ${link(FX, '9100000')}`), extra);

/** An FX controller with one off/on layer for each Bool parameter, showing or hiding an object of the same name. */
function controller(names) {
  const parameters = names.map(name => `  - m_Name: ${name}\n    m_Type: 4\n    m_DefaultBool: 1`).join('\n');
  const layers = names.map((_, i) => `  - m_Name: layer\n    m_StateMachine: {fileID: ${100 + i * 10}}\n    m_DefaultWeight: 1\n    m_SyncedLayerIndex: -1`).join('\n');
  const objects = [object(91, '9100000', 'AnimatorController', `  m_AnimatorParameters:\n${parameters}\n  m_AnimatorLayers:\n${layers}`)];
  for (const [i, name] of names.entries()) {
    const base = 100 + i * 10;
    objects.push(object(1107, base, 'AnimatorStateMachine', `  m_ChildStates:\n  - m_State: {fileID: ${base + 1}}\n  - m_State: {fileID: ${base + 2}}\n  m_DefaultState: {fileID: ${base + 1}}`));
    const clips = [`${i}0`, `${i}1`].map(key => key.padStart(32, 'e'));
    for (const value of [0, 1]) {
      objects.push(object(1102, base + 1 + value, 'AnimatorState', `  m_Motion: ${link(clips[value], '7400000')}\n  m_Transitions:\n  - {fileID: ${base + 3 + value}}`));
      objects.push(object(1101, base + 3 + value, 'AnimatorStateTransition', `  m_DstState: {fileID: ${base + 2 - value}}\n  m_Conditions:\n  - m_ConditionMode: ${1 + value}\n    m_ConditionEvent: ${name}\n    m_EventTreshold: 0`));
      put(`Assets/Avatar/${name.replaceAll('/', '_')}${value}.anim`, yaml(object(74, '7400000', 'AnimationClip', `  m_FloatCurves:
  - curve:
      m_Curve:
      - time: 0
        value: ${value}
        inSlope: 0
        outSlope: 0
    attribute: m_IsActive
    path: ${name.split('/').at(-1)}
    classID: 1`)), clips[value]);
    }
  }
  put('Assets/Avatar/FX.controller', yaml(...objects), FX);
}

const parametersFile = names => yaml(object(114, '11400000', 'MonoBehaviour', `  parameters:\n${names.map(name => `  - name: ${name}\n    valueType: 2\n    saved: 1\n    defaultValue: 1\n    networkSynced: 1`).join('\n')}`));
const menuFile = names => yaml(object(114, '11400000', 'MonoBehaviour', `  controls:\n${names.map(name => `  - name: ${name}\n    type: 102\n    parameter:\n      name: ${name}\n    value: 1`).join('\n')}`));

/** What the reader makes of a repaired prefab together with every file written beside it. */
function reread(prefab, assets) {
  const files = new Map([[AVATAR, read(prefab)]]);
  for (const path of assets) files.set(read(`${path}.meta`).match(/^guid: (\w+)/m)[1], read(path));
  files.set(FX, read('Assets/Avatar/FX.controller'));
  for (const name of readdirSync(at('Assets/Avatar')).filter(name => name.endsWith('.anim'))) {
    const path = `Assets/Avatar/${name}`;
    files.set(read(`${path}.meta`).match(/^guid: (\w+)/m)[1], read(path));
  }
  return createReader(files)({ root: AVATAR });
}

test('a missing menu is rebuilt beside a copy, with pages of eight, and nothing existing changes', () => {
  const names = ['Hat', ...Array.from({ length: 9 }, (_, i) => `Item${i}`)];
  controller(names);
  const original = avatar(DEAD, PARAMETERS);
  put(PREFAB, original, AVATAR);
  put('Assets/Avatar/Parameters.asset', parametersFile(names), PARAMETERS);

  // A stale .meta alone is not a surviving menu.
  put('Assets/Avatar/Lost.asset.meta', `fileFormatVersion: 2\nguid: ${DEAD}\n`);
  const planned = repair({ project, path: PREFAB, dryRun: true });
  expect(existsSync(at('Assets/Avatar/Hero.repaired.prefab'))).toBe(false);
  const result = repair({ project, path: PREFAB });
  expect(result).toEqual(planned);
  expect(result.missing).toEqual([]);
  expect(result.restored).toHaveLength(10);
  expect(read(PREFAB)).toBe(original);
  expect(read('Assets/Avatar/Hero.repaired.prefab')).toContain('m_Name: Untouched');

  const again = reread('Assets/Avatar/Hero.repaired.prefab', ['Assets/Avatar/Hero.repaired.menu.asset', 'Assets/Avatar/Parameters.asset']);
  expect(again.warnings).toEqual([]);
  expect(again.controls.toggles.map(toggle => toggle.name).sort()).toEqual([...names].sort());
  expect(again.controls.toggles.filter(toggle => toggle.menu[0] === 'More')).toHaveLength(3);
});

test('missing parameters are restored for a surviving menu and what cannot be proved is named', () => {
  controller(['Hat']);
  put(PREFAB, avatar(MENU, DEAD), AVATAR);
  put('Assets/Avatar/Menu.asset', menuFile(['Hat', 'Gone']), MENU);

  const result = repair({ project, path: PREFAB });
  expect(result.restored).toEqual(['parameter bool: Hat (default 1)']);
  expect(result.notes).toContain('The menu also uses parameters that could not be restored: Gone');
  const again = reread('Assets/Avatar/Hero.repaired.prefab', ['Assets/Avatar/Hero.repaired.parameters.asset', 'Assets/Avatar/Menu.asset']);
  expect(again.controls.parameters).toMatchObject([{ name: 'Hat', type: 'bool', defaultValue: 1, synced: true, saved: false }]);
});

test('no file is written when both expression files are gone or the controller proves nothing', () => {
  controller(['Hat']);
  put(PREFAB, avatar(DEAD, guid('c')), AVATAR);
  expect(repair({ project, path: PREFAB })).toMatchObject({ files: [], missing: [DEAD, guid('c')] });
  put(PREFAB, avatar(DEAD, PARAMETERS), AVATAR);
  put('Assets/Avatar/Parameters.asset', parametersFile(['Other']), PARAMETERS);
  expect(repair({ project, path: PREFAB }).files).toEqual([]);
});

const addOn = (path, objRef = '{fileID: 0}') => object(114, '12', 'MonoBehaviour', `  content:
    rid: 1
  clip:
    id: ${DEAD}|${path}
    objRef: ${objRef}`);

test('an add-on entry is reconnected only to one asset of the right kind at exactly the saved path', () => {
  const clip = yaml(object(74, '7400000', 'AnimationClip', '  m_Name: Wave'));
  put('Assets/Add On/Wave.anim', clip, OFF);
  put(PREFAB, avatar(MENU, PARAMETERS, addOn('Assets/Add On/Wave.anim')), AVATAR);
  put('Assets/Avatar/Menu.asset', menuFile([]), MENU);
  put('Assets/Avatar/Parameters.asset', parametersFile([]), PARAMETERS);
  controller(['Hat']);

  const result = repair({ project, path: PREFAB });
  expect(result.relinked).toEqual([{ path: 'Assets/Add On/Wave.anim', from: DEAD, to: OFF }]);
  expect(read('Assets/Avatar/Hero.repaired.prefab')).toContain(`id: ${OFF}|Assets/Add On/Wave.anim\n    objRef: {fileID: 7400000, guid: ${OFF}, type: 2}`);

  for (const saved of ['Assets/Other/Wave.anim', '../outside.anim']) {
    put(PREFAB, avatar(MENU, PARAMETERS, addOn(saved)), AVATAR);
    rmSync(at('Assets/Avatar/Hero.repaired.prefab'), { force: true });
    rmSync(at('Assets/Avatar/Hero.repaired.prefab.meta'), { force: true });
    expect(repair({ project, path: PREFAB })).toMatchObject({ files: [], relinked: [], missing: [DEAD] });
  }
  put(PREFAB, avatar(MENU, PARAMETERS, addOn('Assets/Add On/Wave.anim', link(DEAD, '123'))), AVATAR);
  expect(repair({ project, path: PREFAB }).relinked).toEqual([]);
});

test('an existing output, a link, a path outside Assets and damaged input are refused without writing', () => {
  controller(['Hat']);
  put('Assets/Avatar/Parameters.asset', parametersFile(['Hat']), PARAMETERS);
  put(PREFAB, avatar(DEAD, PARAMETERS), AVATAR);
  put('Assets/Avatar/Hero.repaired.menu.asset', 'mine');
  expect(() => repair({ project, path: PREFAB })).toThrow('already exists');
  expect(read('Assets/Avatar/Hero.repaired.menu.asset')).toBe('mine');
  expect(existsSync(at('Assets/Avatar/Hero.repaired.prefab'))).toBe(false);

  put('Outside.prefab', avatar(DEAD, PARAMETERS));
  symlinkSync(at('Outside.prefab'), at('Assets/Link.prefab'));
  put('Assets/Binary.prefab', '%YAML 1.1\n\0');
  put('Assets/Twice.prefab', yaml(object(1, '1', 'GameObject', '  m_Name: a'), object(1, '1', 'GameObject', '  m_Name: b')));
  for (const path of ['Assets/Link.prefab', 'Assets/../Outside.prefab', 'Assets/Binary.prefab', 'Assets/Twice.prefab']) {
    const errors = [];
    expect(main([path, '--project', project], { log: () => {}, error: line => errors.push(line) })).toBe(1);
    expect(errors).toHaveLength(1);
  }
});

test('a GUID used by two files is not trusted', () => {
  controller(['Hat']);
  put(PREFAB, avatar(DEAD, PARAMETERS), AVATAR);
  put('Assets/A.asset', parametersFile(['Hat']), PARAMETERS);
  put('Assets/B.asset', parametersFile(['Hat']), PARAMETERS);
  expect(repair({ project, path: PREFAB }).files).toEqual([]);
});
