import { describe, expect, test } from 'bun:test';
import { readControls } from '../src/controls.js';

const ref = id => ({ fileID: id });
const curve = (path, attribute, value, classID = attribute === 'm_IsActive' ? 1 : 137) =>
  ({ path, attribute, classID, curve: { m_Curve: [{ time: 0, value, inSlope: 0, outSlope: 0 }] } });

// A hand-made avatar: every document lives in one pretend file.
function avatar() {
  const docs = new Map(), warnings = new Set();
  let last = 100;
  const add = (type, data) => {
    const doc = { guid: 'a', id: String(++last), type, data };
    docs.set(doc.id, doc);
    return ref(doc.id);
  };
  const clip = (...curves) => add(74, { m_FloatCurves: curves });
  const state = (motion, { defaults = 0 } = {}) => add(1102, { m_Motion: motion ?? ref('0'), m_Transitions: [], m_WriteDefaultValues: defaults });
  const condition = (parameter, mode, threshold = 0) => ({ m_ConditionEvent: parameter, m_ConditionMode: mode, m_EventTreshold: threshold });
  const transition = (to, ...conditions) => add(1101, { m_DstState: to, m_Conditions: conditions, m_HasExitTime: 0, m_CanTransitionToSelf: 0 });
  const connect = (from, to, ...conditions) => docs.get(from.fileID).data.m_Transitions.push(transition(to, ...conditions));
  const layer = (states, any = []) => ({
    m_DefaultWeight: 1,
    m_SyncedLayerIndex: -1,
    m_StateMachine: add(1107, { m_ChildStates: states.map(m_State => ({ m_State })), m_AnyStateTransitions: any, m_DefaultState: states[0] }),
  });
  // A Bool layer the usual way: off and on, with one transition each way.
  const pair = (parameter, offMotion, onMotion, options) => {
    const off = state(offMotion, options), on = state(onMotion, options);
    connect(off, on, condition(parameter, 1));
    connect(on, off, condition(parameter, 2));
    return layer([off, on]);
  };
  const toggle = (name, parameter, value = 1) => ({ name, type: 102, parameter: { name: parameter }, value });
  const bool = (name, extra) => ({ name, valueType: 2, defaultValue: 0, saved: 1, networkSynced: 1, ...extra });

  function read({ controls, parameters, layers, features, animator = parameters.map(p => ({ m_Name: p.name, m_Type: p.valueType === 2 ? 4 : 3 })) }) {
    const descriptor = {
      guid: 'a', id: '1', type: 114,
      data: {
        customExpressions: 1, customizeAnimationLayers: 1,
        expressionsMenu: controls ? add(114, { controls }) : ref('9999'),
        expressionParameters: parameters ? add(114, { parameters }) : ref('9998'),
        baseAnimationLayers: [{ type: 5, isDefault: 0, animatorController: add(91, { m_AnimatorParameters: animator, m_AnimatorLayers: layers }) }],
      },
    };
    const result = readControls({ descriptor, resolve: (_, target) => docs.get(target?.fileID), warn: code => warnings.add(code) }, features);
    return { ...result, warnings: [...warnings] };
  }
  return { add, clip, state, condition, transition, connect, layer, pair, toggle, bool, read };
}

describe('readControls', () => {
  test('reads a paired Bool toggle with several targets, its parameter and its place in nested menus', () => {
    const a = avatar();
    const off = a.clip(curve('Hat', 'm_IsActive', 0), curve('Body', 'blendShape.Flat', 0));
    const on = a.clip(curve('Hat', 'm_IsActive', 1), curve('Body', 'blendShape.Flat', 100));
    const hat = a.toggle('Hat', 'hat');
    const result = a.read({
      controls: [{ name: 'Clothes', type: 103, subMenu: a.add(114, { controls: [hat] }) }, hat],
      parameters: [a.bool('hat', { defaultValue: 1, networkSynced: 0 })],
      layers: [a.pair('hat', off, on)],
    });
    expect(result.warnings).toEqual([]);
    expect(result.parameters).toEqual([{ name: 'hat', type: 'bool', defaultValue: 1, saved: true, synced: false }]);
    expect(result.toggles).toEqual([{
      name: 'Hat', menu: ['Clothes'], parameter: 'hat', value: 1,
      on: [{ target: 'Hat', property: 'm_IsActive', value: 1 }, { target: 'Body', property: 'blendShape.Flat', value: 100 }],
      off: [{ target: 'Hat', property: 'm_IsActive', value: 0 }, { target: 'Body', property: 'blendShape.Flat', value: 0 }],
    }]);
  });

  test('keeps the choices of one Int parameter together and leaves write-default properties out', () => {
    const a = avatar();
    const states = [a.state(undefined, { defaults: 1 }), a.state(a.clip(curve('Coat', 'm_IsActive', 1)), { defaults: 1 }), a.state(a.clip(curve('Cape', 'm_IsActive', 1)), { defaults: 1 })];
    const result = a.read({
      controls: [a.toggle('Coat', 'wear', 1), a.toggle('Cape', 'wear', 2)],
      parameters: [{ name: 'wear', valueType: 0, defaultValue: 2 }],
      layers: [a.layer(states, states.map((to, value) => a.transition(to, a.condition('wear', 6, value))))],
    });
    expect(result.warnings).toEqual([]);
    expect(result.parameters[0]).toMatchObject({ type: 'int', defaultValue: 2 });
    expect(result.toggles.map(({ value, on, off }) => ({ value, on, off }))).toEqual([
      { value: 1, on: [{ target: 'Coat', property: 'm_IsActive', value: 1 }], off: [] },
      { value: 2, on: [{ target: 'Cape', property: 'm_IsActive', value: 1 }], off: [] },
    ]);
  });

  const hatClips = a => [a.clip(curve('Hat', 'm_IsActive', 0)), a.clip(curve('Hat', 'm_IsActive', 1))];
  test('rebuilds a missing menu from declared, working switches but never a private FX input', () => {
    const a = avatar(), features = {};
    const result = a.read({ features, parameters: [a.bool('Wear/Hat'), a.bool('Unused')],
      animator: [{ m_Name: 'Wear/Hat', m_Type: 4 }, { m_Name: 'Internal', m_Type: 4 }],
      layers: [a.pair('Wear/Hat', ...hatClips(a))] });
    expect(features.menu).toMatchObject([{ name: 'Hat', parameter: 'Wear/Hat', folders: ['Wear'] }]);
    expect(result.toggles[0].on[0]).toEqual({ target: 'Hat', property: 'm_IsActive', value: 1 });
  });

  test('restores a missing parameter from its controller default, not a built-in gesture input', () => {
    const a = avatar(), features = {};
    a.read({ features, controls: [a.toggle('Hat', 'hat'), a.toggle('Pose', 'GestureLeft')],
      animator: [{ m_Name: 'hat', m_Type: 4, m_DefaultBool: 1 }, { m_Name: 'GestureLeft', m_Type: 3 }],
      layers: [a.pair('hat', ...hatClips(a))] });
    expect(features.parameters).toEqual([{ name: 'hat', type: 'bool', default: 1, synced: true, saved: false }]);
  });

  test('a live 1D tree recovers a radial dial or its missing float without flattening the motion', () => {
    const a = avatar(), name = 'Eyes/Hue';
    const tree = a.add(206, { m_BlendType: 0, m_BlendParameter: name, m_Childs: hatClips(a).map((m_Motion, m_Threshold) => ({ m_Motion, m_Threshold })) });
    const common = { layers: [a.layer([a.state(tree)])], animator: [{ m_Name: name, m_Type: 1, m_DefaultFloat: 0.4 }] };
    const menu = {}, params = {};
    a.read({ ...common, features: menu, parameters: [{ name, valueType: 1 }] });
    expect(menu.menu).toMatchObject([{ name: 'Hue', folders: ['Eyes'], type: 'slider', sub: [name] }]);
    a.read({ ...common, features: params, controls: [{ type: 203, name: 'Hue', subParameters: [{ name }] }] });
    expect(params.parameters).toMatchObject([{ name, type: 'float', default: 0.4 }]);
  });

  const rejected = {
    'controls-missing-value': a => [a.pair('hat', undefined, hatClips(a)[1])],
    'controls-unsupported-curve': a => [a.pair('hat', hatClips(a)[0], a.clip(curve('Hat', 'm_LocalScale.x', 1, 4)))],
    'controls-animated-curve': a => {
      const moving = curve('Hat', 'blendShape.Puff', 0);
      moving.curve.m_Curve.push({ time: 1, value: 100, inSlope: 0, outSlope: 0 });
      return [a.pair('hat', hatClips(a)[0], a.clip(moving))];
    },
    // Turns on with the parameter and never off again.
    'controls-ambiguous-state': a => {
      const [off, on] = hatClips(a).map(motion => a.state(motion));
      a.connect(off, on, a.condition('hat', 1));
      return [a.layer([off, on])];
    },
    'controls-shared-layer': a => {
      const [off, on] = hatClips(a).map(motion => a.state(motion));
      a.connect(off, on, a.condition('hat', 1), a.condition('other', 1));
      a.connect(on, off, a.condition('hat', 2));
      return [a.layer([off, on])];
    },
    'controls-overridden-target': a => [a.pair('hat', ...hatClips(a)), a.layer([a.state(hatClips(a)[0])])],
  };
  for (const [warning, layers] of Object.entries(rejected)) {
    test(`reports ${warning} instead of guessing`, () => {
      const a = avatar();
      const result = a.read({ controls: [a.toggle('Hat', 'hat')], parameters: [a.bool('hat')], layers: layers(a) });
      expect(result).toEqual({ parameters: [], toggles: [], warnings: [warning] });
    });
  }

  test('rejects both switches when two of them fight over one property', () => {
    const a = avatar();
    const on = () => a.clip(curve('Hat', 'm_IsActive', 1));
    const result = a.read({
      controls: [a.toggle('One', 'one'), a.toggle('Two', 'two')],
      parameters: [a.bool('one'), a.bool('two')],
      layers: [a.pair('one', undefined, on(), { defaults: 1 }), a.pair('two', undefined, on(), { defaults: 1 })],
    });
    expect(result).toEqual({ parameters: [], toggles: [], warnings: ['controls-shared-target'] });
  });

  test('stops at a menu that contains itself and still reads its toggles', () => {
    const a = avatar();
    const controls = [a.toggle('Hat', 'hat')];
    const loop = a.add(114, { controls });
    controls.push({ name: 'Again', type: 103, subMenu: loop });
    const result = a.read({ controls, parameters: [a.bool('hat')], layers: [a.pair('hat', ...hatClips(a))] });
    expect(result.toggles.map(toggle => toggle.name)).toEqual(['Hat']);
    expect(result.warnings).toEqual(['controls-recursive-menu']);
  });
});
