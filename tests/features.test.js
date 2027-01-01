import { describe, expect, test } from 'bun:test';
import { readAvatar } from 'avatar-bridge';

const root = 'a'.repeat(32), model = 'c'.repeat(32), clip = '1'.repeat(32), mat = '2'.repeat(32), fx = '3'.repeat(32);
// 64-bit IDs one apart, which round to the same JS number.
const rid = n => `81234567890123450${n}`;

// Hand-made prefab in the layout the editor saves.
const object = (id, name) => `--- !u!1 &${id}
GameObject:
  m_Name: ${name}
`;
const mesh = (id, gameObject) => `--- !u!137 &${id}
SkinnedMeshRenderer:
  m_GameObject: {fileID: ${gameObject}}
`;
const component = (id, gameObject, body) => `--- !u!114 &${id}
MonoBehaviour:
  m_GameObject: {fileID: ${gameObject}}
  m_Script: {fileID: 11500000, guid: d9e94e501a2d4c95bff3d5601013d923, type: 3}
${body}`;
const indent = (text, spaces) => text.trim().split('\n').map(line => ' '.repeat(spaces) + line).join('\n');
const reference = ([id, type, data]) => `    - rid: ${id}
      type: {class: ${type}, ns: VF.Model, asm: VRCFury}
      data:
${indent(data, 8)}
`;
const feature = (id, type, data, extra = []) => component(id, 10, `  content:
    rid: ${rid(0)}
  references:
    version: 2
    RefIds:
${[[rid(0), type, data], ...extra].map(reference).join('')}`);
const actionList = (...ids) => `actions:${ids.length ? ids.map(id => `\n- rid: ${id}`).join('') : ' []'}`;
const scene = object(10, 'Outfit') + object(11, 'Hat') + object(12, 'Coat') + mesh(22, 12) + `--- !u!4 &13 stripped
Transform:
  m_CorrespondingSourceObject: {fileID: -9223372036854775807, guid: ${model}, type: 3}
`;
const read = (...components) => readAvatar({ files: new Map([[root, scene + components.join('')]]), root, model });

const toggle = (name, actions, more = '') => `version: 3
name: ${name}
state:
${indent(actionList(...actions), 2)}
saved: 1
${more}`;

describe('features', () => {
  test('reads a toggle with object, shape, scale, clip and material actions', () => {
    const { features, warnings } = read(feature(100, 'Toggle', toggle('Clothes/Hat', [rid(1), rid(2), rid(3), rid(4), rid(5)], `defaultOn: 1
enableExclusiveTag: 1
exclusiveTag: hats, heads
`), [
      [rid(1), 'ObjectToggleAction', 'version: 1\nobj: {fileID: 11}\nmode: 1'],
      [rid(2), 'BlendShapeAction', 'blendShape: Flat\nblendShapeValue: 80\nrenderer: {fileID: 22}\nallRenderers: 0'],
      [rid(3), 'ScaleAction', 'obj: {fileID: 13}\nscale: 0.5'],
      [rid(4), 'AnimationClipAction', `clip:\n  version: 1\n  id: ${clip}|Assets/Wave.anim\n  objRef: {fileID: 0}`],
      [rid(5), 'MaterialAction', `obj: {fileID: 0}\nrenderer: {fileID: 22}\nmaterialIndex: 1\nmat:\n  objRef: {fileID: 2100000, guid: ${mat}, type: 2}`],
    ]));
    expect(warnings).toEqual([]);
    expect(features.unsupported).toEqual([]);
    expect(features.toggles).toEqual([{
      path: ['Clothes', 'Hat'], owner: 'Outfit', default: true, saved: true, hold: false, slider: false, sliderDefault: 0,
      exclusive: ['hats', 'heads'], exclusiveOffState: false, parameter: null,
      actions: [
        { type: 'active', target: 'Hat', state: 'off' },
        { type: 'blendShape', renderer: 'Coat', shape: 'Flat', value: 80 },
        { type: 'scale', target: '@id:-9223372036854775807', scale: 0.5 },
        { type: 'clip', clip: { guid: clip, fileID: '7400000' } },
        { type: 'material', renderer: 'Coat', slot: 1, material: { guid: mat, fileID: '2100000' } },
      ],
    }]);
  });

  test('reads the picture of a toggle from both saved forms, and names one it cannot find', () => {
    const show = [rid(1), 'ObjectToggleAction', 'obj: {fileID: 11}'], png = '4'.repeat(32);
    for (const icon of [`  fileID: 2800000\n  guid: ${png}\n  type: 3`, `  id: ${png}|Assets/Hat.png\n  objRef: {fileID: 0}`]) {
      const { features } = read(feature(100, 'Toggle', toggle('Hat', [rid(1)], `enableIcon: 1\nicon:\n${icon}`), [show]));
      expect(features.toggles[0].icon).toEqual({ guid: png, fileID: '2800000' });
      expect(features.unsupported).toEqual([]);
    }
    const { features } = read(feature(100, 'Toggle', toggle('Hat', [rid(1)], 'enableIcon: 1\nicon:\n  id: Assets/Hat.png\n  objRef: {fileID: 0}'), [show]));
    expect(features.toggles[0].icon).toBeUndefined();
    expect(features.unsupported).toEqual([{ code: 'option-icon', feature: 'Toggle', owner: 'Outfit', name: 'Hat' }]);
  });

  test('drops the whole toggle when one part of it is not understood', () => {
    const show = [rid(1), 'ObjectToggleAction', 'obj: {fileID: 11}'];
    for (const [code, ids, extra, option] of [
      ['action-material-property', [rid(1), rid(2)], [[rid(2), 'MaterialPropertyAction', 'propertyName: _Scale']], ''],
      ['missing-target', [rid(1), rid(2)], [[rid(2), 'ScaleAction', 'obj: {fileID: 999}\nscale: 2']], ''],
      ['option-security', [rid(1)], [], 'securityEnabled: 1'],
    ]) {
      const { features } = read(feature(100, 'Toggle', toggle('Hat', ids, option), [show, ...extra]));
      expect(features.toggles).toEqual([]);
      expect(features.unsupported).toEqual([{ code, feature: 'Toggle', owner: 'Outfit', name: 'Hat' }]);
    }
  });

  test('keeps mutually exclusive platform writes on the same switch', () => {
    const { features } = read(feature(100, 'Toggle', toggle('Hat', [rid(1), rid(2)]), [
      [rid(1), 'ObjectToggleAction', 'obj: {fileID: 11}\ndesktopActive: 1'],
      [rid(2), 'ScaleAction', 'obj: {fileID: 12}\nscale: 2\nandroidActive: 1'],
    ]));
    expect(features.toggles[0].actions).toMatchObject([{ target: 'Hat', platform: 'pc' }, { target: 'Coat', platform: 'quest' }]);
  });

  test('a local scalar material action retains zero and its renderer', () => {
    // The first points at the object, the older save at its Renderer.
    for (const target of ['renderer2: {fileID: 12}\npropertyType: 0', 'renderer: {fileID: 22}']) {
      const { features } = read(feature(100, 'Toggle', toggle('Glow', [rid(1)]), [
        [rid(1), 'MaterialPropertyAction', `propertyName: _EmissionStrength\nvalue: 0\n${target}\naffectAllMeshes: 0\nlocalOnly: 1`],
      ]));
      expect(features.toggles[0].actions).toEqual([{ type: 'materialFloat', renderer: 'Coat', property: '_EmissionStrength', value: 0, audience: 'local' }]);
    }
  });

  test('a material action can cover every mesh, and a colour is not a slider', () => {
    const action = (type) => [[rid(1), 'MaterialPropertyAction', `propertyName: _Color\nvalue: 1\naffectAllMeshes: 1\npropertyType: ${type}`]];
    const slider = read(feature(100, 'Toggle', toggle('Glow', [rid(1)]), action(0))).features;
    expect(slider.toggles[0].actions).toEqual([{ type: 'materialFloat', renderer: null, property: '_Color', value: 1 }]);
    const colour = read(feature(100, 'Toggle', toggle('Glow', [rid(1)]), action(1))).features;
    expect(colour.toggles).toEqual([]);
    expect(colour.unsupported).toMatchObject([{ code: 'action-material-property' }]);
  });

  test('separate local actions keep the remote and first person objects independent', () => {
    const { features } = read(feature(100, 'Toggle', toggle('Prop', [rid(1)], `separateLocal: 1
localState:
  actions:
  - rid: ${rid(2)}`), [
      [rid(1), 'ObjectToggleAction', 'obj: {fileID: 11}'],
      [rid(2), 'ObjectToggleAction', 'obj: {fileID: 12}'],
    ]));
    expect(features.toggles[0].actions).toMatchObject([{ target: 'Hat', audience: 'remote' }, { target: 'Coat', audience: 'local' }]);
  });

  test('relinks only an unambiguous matching controller path, with the original GUID taking priority', () => {
    const path = 'Assets/VRLabs/Marker/Pen.controller';
    const files = new Map([[root, scene + feature(100, 'FullController', `controller:\n  id: ${fx}|${path}`)]]);
    const resolve = entries => readAvatar({ files, root, model, paths: new Map(entries) });
    const used = result => result.features.controllers[0].controllers[0].ref.guid;
    expect(used(resolve([[clip, path]]))).toBe(clip);
    expect(used(resolve([[clip, path], [fx, 'Assets/Moved.controller']]))).toBe(fx);
    expect(used(resolve([[clip, path], [mat, path]]))).toBe(fx);
    expect(resolve([]).replacements).toEqual(['marker']);
  });

  test('reads an older save with numbered references and a mode-less flip', () => {
    const { features } = read(component(100, 10, `  vrcfSerVersion: 7
  config:
    features:
    - id: 0
    - id: 1
  references:
    version: 1
    00000000:
      type: {class: Toggle, ns: VF.Model.Feature, asm: VRCFury}
      data:
        version: 0
        name: Hat
        state:
          actions:
          - id: 2
        defaultSliderValue: 1
    00000001:
      type: {class: ArmatureLink, ns: VF.Model.Feature, asm: VRCFury}
      data:
        version: 3
        propBone: {fileID: 11}
        boneOnAvatar: 10
        bonePathOnAvatar:
        keepBoneOffsets2: 2
    00000002:
      type: {class: ObjectToggleAction, ns: VF.Model.StateAction, asm: VRCFury}
      data:
        obj: {fileID: 11}
`));
    expect(features.toggles).toMatchObject([{ path: ['Hat'], sliderDefault: 0, actions: [{ type: 'active', target: 'Hat', state: 'flip' }] }]);
    expect(features.links).toMatchObject([{ prop: 'Hat', targets: [{ bone: 'Head', to: '', path: '' }], recursive: null, align: null, keepOffsets: 'no' }]);
  });

  test('keeps blinking overrides on just the hand sign that requests them', () => {
    const row = (hand, sign, comboSign, extra = '') => `- hand: ${hand}
  sign: ${sign}
  comboSign: ${comboSign}
  state:
    actions:
    - rid: ${rid(1)}
  enableExclusiveTag: 1
  exclusiveTag: mouth
${extra}`;
    const { features } = read(feature(100, 'GestureDriver', `gestures:
${row(3, 1, 4, '  enableWeight: 1\n')}${row(2, 2, 0, '  disableBlinking: 1\n')}`,
      [[rid(1), 'BlendShapeAction', 'blendShape: Smile\nblendShapeValue: 100\nrenderer: {fileID: 0}\nallRenderers: 1']]));
    expect(features.gestures[0]).toEqual({
      owner: 'Outfit', hand: 'combo', sign: 'fist', sign2: 'peace', weight: true, exclusive: ['mouth'], transition: 0.1,
      actions: [{ type: 'blendShape', renderer: null, shape: 'Smile', value: 100 }],
    });
    expect(features.gestures[1]).toMatchObject({ hand: 'right', sign: 'open', disableBlinking: true });
    expect(features.unsupported).toEqual([]);
  });

  test('reads clothing links and a full controller, and lists features it cannot copy', () => {
    const { features } = read(
      feature(100, 'ArmatureLink', `version: 7
propBone: {fileID: 12}
linkTo:
- useBone: 1
  bone: 54
  offset:
- useBone: 0
  useObj: 0
  offset: Armature/Hips
recursive: 1
alignScale: 1
removeBoneSuffix: _Coat`),
      feature(101, 'BlendShapeLink', 'baseObj: Body\nlinkSkins:\n- renderer: {fileID: 22}\nincludeAll: 1\nexcludes: []\nincludes: []'),
      feature(102, 'FullController', `version: 4
controllers:
- controller:
    objRef: {fileID: 9100000, guid: ${fx}, type: 2}
  type: 5
menus: []
prms: []
globalParams:
- Lamp
rewriteBindings:
- from: Old/
  to:
  delete: 0`),
      feature(103, 'ShowInFirstPerson', 'version: 0'),
    );
    expect(features.links).toEqual([
      {
        type: 'armature', owner: 'Outfit', prop: 'Coat',
        targets: [{ bone: 'UpperChest', to: '', path: '' }, { bone: '', to: '', path: 'Armature/Hips' }],
        recursive: true, align: { position: false, rotation: false, scale: true }, keepOffsets: null,
        removeSuffix: '_Coat', forceOneWorldScale: false, removeParentConstraints: true,
      },
      { type: 'blendshape', owner: 'Outfit', base: 'Body', renderers: ['Coat'], includeAll: true, exactMatch: false },
    ]);
    expect(features.controllers).toMatchObject([{
      owner: 'Outfit', root: 'Outfit', controllers: [{ ref: { guid: fx, fileID: '9100000' }, layer: 'FX' }],
      menus: [], parameters: [], globalParameters: ['Lamp'], bindingRewrites: [{ from: 'Old/', to: '', delete: false }],
    }]);
    expect(features.headVisible).toEqual(['Outfit']);
    expect(features.unsupported).toEqual([]);
  });
});
