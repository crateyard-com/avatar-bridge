import { describe, expect, test } from 'bun:test';
import { copyBehaviourAssets, readAvatarLayers } from 'avatar-bridge';

const SDK3 = '67cc4cb7839cd3741b63733d5adf0442';
const id = (letter) => letter.repeat(32);
const rename = (guid) => guid.replace(/./g, (letter) => (letter === 'a' ? '1' : letter === 'b' ? '2' : '3'));
const yaml = (...objects) => `%YAML 1.1\n%TAG !u! tag:unity3d.com,2011:\n${objects.join('')}`;
const part = (key, script) => `--- !u!114 &${key}\nMonoBehaviour:\n  m_Enabled: 1\n  m_Script: {fileID: ${script}, type: 3}\n  value: 1\n`;
const state = (behaviours, motion = '{fileID: 0}') => `--- !u!1102 &5\nAnimatorState:\n  m_Name: Wave\n  m_StateMachineBehaviours:\n${behaviours.map((key) => `  - {fileID: ${key}}\n`).join('')}  m_Motion: ${motion}\n  m_Speed: 0.7300001\n`;
const TRACKING = `-646210727, guid: ${SDK3}`, UNKNOWN = `11500000, guid: ${id('d')}`;

const copy = (files, options = {}) => copyBehaviourAssets({
  start: [id('a')], rename, open: async (guid) => (files[guid] ? { name: 'File', ...files[guid] } : null), ...options,
});

describe('copyBehaviourAssets', () => {
  test('keeps what VRChat knows word for word and gives every file a new id', async () => {
    const motion = `{fileID: 7400000, guid: ${id('b')}, type: 2}`;
    const clip = '--- !u!74 &7400000\nAnimationClip:\n  m_Name: wave\n  m_SampleRate: 60.000004\n  m_Events: []\n';
    const { files, lost } = await copy({
      [id('a')]: { extension: 'controller', text: yaml(part('-7', TRACKING), state(['-7'], motion)) },
      [id('b')]: { extension: 'anim', text: yaml(clip) },
    });
    expect(lost).toEqual([]);
    expect(files.map(({ guid }) => guid)).toEqual([id('1'), id('2')]);
    expect(files[0].text).toBe(yaml(part('-7', TRACKING), state(['-7'], motion)).replace(id('b'), id('2')));
    expect(files[1].text).toBe(yaml(clip));
  });

  test('takes out scripts it does not know, with the entry that names them', async () => {
    const { files, lost } = await copy({ [id('a')]: { extension: 'controller', text: yaml(part('8', UNKNOWN), part('-7', TRACKING), state(['8', '-7'])) } });
    expect(lost).toEqual(['animation-script']);
    expect(files[0].text).not.toContain(id('d'));
    expect(files[0].text).toContain('  m_StateMachineBehaviours:\n  - {fileID: -7}\n  m_Motion');

    const alone = await copy({ [id('a')]: { extension: 'controller', text: yaml(part('8', UNKNOWN), state(['8'])) } });
    expect(alone.files[0].text).toContain('  m_StateMachineBehaviours: []\n  m_Motion');
  });

  test('says nothing about leftovers that nothing in the file leads to', async () => {
    const main = '--- !u!91 &9100000\nAnimatorController:\n  m_Name: A\n  m_AnimatorLayers:\n  - m_StateMachine: {fileID: 5}\n--- !u!1107 &5\nAnimatorStateMachine:\n  m_Name: Base\n';
    const left = `--- !u!1102 &6\nAnimatorState:\n  m_Motion: {fileID: 7400000, guid: ${'c'.repeat(32)}, type: 2}\n--- !u!114 &7\nMonoBehaviour:\n  m_Script: {fileID: 292304312, guid: ${'d'.repeat(32)}, type: 3}\n`;
    const copy = (text) => copyBehaviourAssets({ start: ['a'.repeat(32)], rename: (guid) => guid, open: async (guid) => (guid === 'a'.repeat(32) ? { name: 'A', extension: 'controller', text: `%YAML 1.1\n%TAG !u! tag:unity3d.com,2011:\n${text}` } : null) });
    expect((await copy(main + left)).lost).toEqual([]);
    const inUse = main.replace('  m_Name: Base\n', '  m_ChildStates:\n  - m_State: {fileID: 6}\n  m_StateMachineBehaviours:\n  - {fileID: 7}\n');
    expect((await copy(inUse + left)).lost.sort()).toEqual(['animation-missing', 'animation-script']);
  });

  test('does not let a state part pass as a menu file', async () => {
    const { files, lost } = await copy({ [id('a')]: { extension: 'asset', text: yaml(part('11400000', TRACKING)) } });
    expect(files).toEqual([]);
    expect(lost).toEqual(['animation-script', 'animation-unreadable']);
  });

  test('removes events and links to files that are not there', async () => {
    const clip = '--- !u!74 &7400000\nAnimationClip:\n  m_Events:\n  - time: 0\n    functionName: Run\n    data: \n  - time: 1\n    functionName: Stop\n  m_Name: wave\n';
    const { files, lost } = await copy({
      [id('a')]: { extension: 'controller', text: yaml(state([], `{fileID: 7400000, guid: ${id('c')}, type: 2}`), '--- !u!91 &9100000\nAnimatorController:\n  m_State: {fileID: 5}\n' + `  m_Clip: {fileID: 7400000, guid: ${id('b')}, type: 2}\n`) },
      [id('b')]: { extension: 'anim', text: yaml(clip) },
    });
    expect(lost).toEqual(['animation-missing']);
    expect(files[0].text).toContain('m_Motion: {fileID: 0}');
    expect(files[1].text).toBe(yaml('--- !u!74 &7400000\nAnimationClip:\n  m_Events: []\n  m_Name: wave\n'));
  });

  test('refuses text that hides objects from the check', async () => {
    const hidden = [`---  !u!114 &9\nMonoBehaviour:\n`, `--- !u!74 &7400000 stripped\nAnimationClip:\n`, '--- !u!74 &7400000\nAnimationClip:\n'];
    for (const extra of hidden) {
      const { files } = await copy({ [id('a')]: { extension: 'anim', text: yaml('--- !u!74 &7400000\nAnimationClip:\n  m_Name: a\n', extra) } });
      expect(files).toEqual([]);
    }
  });

  test('follows links and scripts that Unity broke over two lines', async () => {
    const broken = (text) => text.replaceAll(', type:', ',\n      type:');
    const { files, lost } = await copy({
      [id('a')]: { extension: 'controller', text: yaml(broken(part('-7', TRACKING)), broken(part('8', UNKNOWN)), broken(state(['-7', '8'], `{fileID: 7400000, guid: ${id('b')}, type: 2}`))) },
      [id('b')]: { extension: 'anim', text: yaml('--- !u!74 &7400000\nAnimationClip:\n  m_Name: a\n') },
    });
    expect(lost).toEqual(['animation-script']);
    expect(files.map(({ guid }) => guid)).toEqual([id('1'), id('2')]);
    expect(files[0].text).toContain(`guid: ${SDK3},\n      type: 3}`);
    expect(files[0].text).toContain(`guid: ${id('2')},\n      type: 2}`);
  });

  test('keeps the link to a shader only when it is installed', async () => {
    const text = yaml(`--- !u!21 &2100000\nMaterial:\n  m_Shader: {fileID: 4800000, guid: ${id('b')}, type: 3}\n`);
    const shader = async (options) => (await copy({ [id('a')]: { extension: 'mat', text } }, options)).files[0].text.match(/m_Shader: (.*)/)[1];
    expect(await shader()).toBe('{fileID: 0}');
    expect(await shader({ installed: (guid) => guid === id('b') })).toContain(id('b'));
  });

  test('points to pictures and sounds that travel another way', async () => {
    const icon = `--- !u!114 &11400000\nMonoBehaviour:\n  m_Script: {fileID: -340790334, guid: ${SDK3}, type: 3}\n  controls:\n  - name: Hat\n    icon: {fileID: 2800000, guid: ${id('b')}, type: 3}\n`;
    const { files, links, lost } = await copy({ [id('a')]: { extension: 'asset', text: yaml(icon) } }, { keep: (guid) => guid === id('b') });
    expect([links, lost]).toEqual([[id('b')], []]);
    expect(files[0].text).toContain(`icon: {fileID: 2800000, guid: ${id('2')}, type: 3}`);
  });
});

describe('readAvatarLayers', () => {
  const link = (guid) => `{fileID: 9100000, guid: ${guid},\n      type: 2}`;
  const layer = (type, guid) => `  - isEnabled: 0\n    type: ${type}\n    animatorController: ${guid ? link(guid) : '{fileID: 0}'}\n    mask: {fileID: 0}\n    isDefault: ${guid ? 0 : 1}\n`;
  const avatar = `%YAML 1.1\n--- !u!114 &42\nMonoBehaviour:\n  m_Script: {fileID: 542108242, guid: ${SDK3}, type: 3}\n  customExpressions: 1\n  expressionsMenu: ${link(id('b'))}\n  expressionParameters: {fileID: 0}\n  customizeAnimationLayers: 1\n  baseAnimationLayers:\n${layer(3)}${layer(5, id('a'))}  specialAnimationLayers:\n${layer(6, id('c'))}  AnimationPreset: {fileID: 0}\n`;
  const change = (path, value, guid) => `    - target: {fileID: 42, guid: ${id('e')}, type: 3}\n      propertyPath: ${path}\n      value: ${value}\n      objectReference: ${guid ? link(guid) : '{fileID: 0}'}\n`;

  test('lists the layers an avatar fills in itself', () => {
    expect(readAvatarLayers([{ guid: id('e'), text: avatar }])).toEqual({
      layers: [{ special: false, type: 5, controller: id('a'), mask: null }, { special: true, type: 6, controller: id('c'), mask: null }],
      menu: id('b'), parameters: null,
    });
  });

  test('lets the outermost prefab win', () => {
    const outer = (guid) => `--- !u!1001 &1\nPrefabInstance:\n${change('baseAnimationLayers.Array.data[1].animatorController', '', guid)}${change('expressionsMenu', '', guid)}`;
    const read = readAvatarLayers([{ guid: id('1'), text: outer(id('d')) }, { guid: id('2'), text: outer(id('f')) }, { guid: id('e'), text: avatar }]);
    expect([read.layers[0].controller, read.menu]).toEqual([id('d'), id('d')]);
  });

  test('does not guess between two avatars', () => {
    expect(readAvatarLayers([{ guid: id('e'), text: avatar }, { guid: id('f'), text: avatar }])).toBeNull();
  });
});
