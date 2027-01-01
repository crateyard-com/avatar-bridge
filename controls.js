// Native menu toggles: which objects, renderers and blend shapes each one changes, read from
// the expressions menu, the expression parameters and the FX animator controller.
// Only behaviour that depends on one parameter alone is reported. Everything else is named in a warning.

const FX = 5;
const SUBMENU = 103, TOGGLE = 102, BUTTON = 101;
const INT = 0, FLOAT = 1, BOOL = 2;
// Unity animator parameter types.
const A_FLOAT = 1, A_INT = 3, A_BOOL = 4;
const MAX = { parameters: 1024, controls: 512, menuDepth: 8, layers: 128, values: 64, objects: 4096, curves: 20000, keys: 1024, work: 2e6 };
const LIMIT = Symbol('limit');

const list = value => Array.isArray(value) ? value : [];
const off = value => value === 0 || value === false;
const num = value => typeof value === 'number' ? value : typeof value === 'string' && value ? Number(value) : NaN;
const text = (value, max = 200) => typeof value === 'string' && value.length <= max && !/[\x00-\x1f]/.test(value) ? value : '';
const linked = ref => !!ref?.fileID && ref.fileID !== '0';
const usable = transitions => (transitions.some(t => t.solo) ? transitions.filter(t => t.solo) : transitions).filter(t => !t.mute);

export function readControls(ctx, features) {
  const warn = code => ctx.warn(`controls-${code}`);
  try {
    return read(ctx, warn, features);
  } catch (error) {
    if (error !== LIMIT) throw error;
    warn('limit');
    return { parameters: [], toggles: [] };
  }
}

function read(ctx, warn, features) {
  const empty = { parameters: [], toggles: [] };
  const descriptor = ctx.descriptor, data = descriptor?.data;
  if (!data || off(data.customExpressions) || off(data.customizeAnimationLayers)) return empty;
  const linkedDoc = (doc, ref, type) => {
    const found = linked(ref) ? ctx.resolve(doc, ref) : undefined;
    return found?.type === type && found.data ? found : undefined;
  };

  const menu = linkedDoc(descriptor, data.expressionsMenu, 114);
  const expressionDoc = linkedDoc(descriptor, data.expressionParameters, 114);
  if (!menu && linked(data.expressionsMenu)) warn('missing-menu');
  if (!expressionDoc && linked(data.expressionParameters)) warn('missing-parameters');
  if (!menu && !expressionDoc) return empty;

  const fx = list(data.baseAnimationLayers).find(layer => num(layer?.type) === FX);
  if (!fx || (fx.isDefault && !off(fx.isDefault)) || !linked(fx.animatorController)) return warn('no-fx-controller'), empty;
  const controller = ctx.resolve(descriptor, fx.animatorController);
  if (controller?.type === 221) return warn('override-controller'), empty;
  if (controller?.type !== 91) return warn('missing-controller'), empty;
  const animator = readController(controller, linkedDoc);
  if (animator.synced) return warn('synced-layer'), empty;
  const expressions = expressionDoc ? readParameters(expressionDoc) : inferredParameters(animator);
  const radials = new Set();
  const candidates = menu ? readMenu(menu, expressions, linkedDoc, warn, radials) : inferredMenu(expressions, animator);
  if (!candidates.length && !animator.sliders.size) return empty;

  const groups = new Map();
  for (const toggle of candidates) {
    if (!groups.has(toggle.parameter)) groups.set(toggle.parameter, []);
    groups.get(toggle.parameter).push(toggle.value);
  }
  const machine = createMachine(animator, expressions);
  const accepted = new Map(), owners = new Map();
  for (const [name, values] of groups) {
    const result = evaluate(name, values, expressions.get(name), animator, machine);
    if (typeof result === 'string') { warn(result); continue; }
    accepted.set(name, result);
    for (const key of result.keys()) owners.set(key, (owners.get(key) ?? 0) + 1);
  }
  for (const [name, writes] of accepted) {
    if ([...writes.keys()].some(key => owners.get(key) > 1)) { warn('shared-target'); accepted.delete(name); }
  }

  const size = candidates.reduce((sum, toggle) => sum + (accepted.get(toggle.parameter)?.size ?? 0), 0);
  if (size > MAX.objects) throw LIMIT;
  // The original FX controller is still used. Supply just the absent half
  // of its UI via the same native menu compiler used for prefab add-ons.
  if (features && (!menu || !expressionDoc)) {
    for (const name of animator.sliders) {
      const info = expressions.get(name);
      if (info?.type !== FLOAT || animator.parameters.get(name)?.type !== A_FLOAT || animator.driven.has(name)) continue;
      if (menu) {
        if (!radials.has(name)) continue;
        const parameters = features.parameters ??= [];
        if (!parameters.some(item => item.name === name)) parameters.push({ name, type: 'float', default: info.defaultValue, saved: false, synced: true });
      } else {
        const folders = name.split('/').filter(Boolean), label = folders.pop();
        if (!label || folders.length > MAX.menuDepth) continue;
        const items = features.menu ??= [];
        if (!items.some(item => item.sub?.includes(name))) items.push({ name: label, folders, type: 'slider', parameter: '', value: 0, sub: [name], labels: [] });
      }
    }
  }
  if (features && accepted.size && !menu) {
    const items = features.menu ??= [];
    for (const { name, parameter, value, menu: folders } of candidates) {
      if (!accepted.has(parameter) || items.some(item => item.parameter === parameter && item.value === value)) continue;
      items.push({ name, parameter, value, folders, type: 'toggle', sub: [], labels: [] });
    }
  }
  if (features && accepted.size && !expressionDoc) {
    const parameters = features.parameters ??= [];
    for (const name of accepted.keys()) {
      if (parameters.some(item => item.name === name)) continue;
      const { type, defaultValue } = expressions.get(name);
      parameters.push({ name, type: type === BOOL ? 'bool' : 'int', default: defaultValue, saved: false, synced: true });
    }
  }
  const writesFor = (name, value) => [...accepted.get(name).values()].flatMap(({ target, property, values }) =>
    values.has(value) ? [{ target, property, value: values.get(value) }] : []);
  return {
    parameters: [...expressions].filter(([name]) => accepted.has(name)).map(([name, { type, defaultValue, saved, synced }]) =>
      ({ name, type: type === BOOL ? 'bool' : 'int', defaultValue, saved, synced })),
    toggles: candidates.filter(toggle => accepted.has(toggle.parameter)).map(toggle =>
      ({ ...toggle, on: writesFor(toggle.parameter, toggle.value), off: writesFor(toggle.parameter, 0) })),
  };
}

// A missing declaration can only be replaced for a switch that the actual
// menu asks for. Never turn VRChat inputs or driver outputs into user controls.
function inferredParameters(animator) {
  const found = new Map();
  for (const [name, { type, initial }] of animator.parameters) {
    if (type !== A_BOOL && type !== A_INT && type !== A_FLOAT) continue;
    if (/^(?:IsLocal|Viseme|Voice|Gesture(?:Left|Right)(?:Weight)?|Velocity[XYZ]|VelocityMagnitude|AngularY|Upright|Grounded|Seated|AFK|TrackingType|VRMode|MuteSelf|InStation|Earmuffs|IsOnFriendsList|AvatarVersion|VRCEmote|VRCFaceBlendH|VRCFaceBlendV|ScaleModified|IsAnimatorEnabled|PreviewMode|AnimatorTrackingControl)$/.test(name)) continue;
    if (initial < 0 || initial > (type === A_INT ? 255 : 1) || (type !== A_FLOAT && !Number.isInteger(initial))) continue;
    let kind = INT;
    if (type === A_BOOL) kind = BOOL;
    else if (type === A_FLOAT) kind = FLOAT;
    found.set(name, { type: kind, defaultValue: initial, saved: false, synced: true });
  }
  return found;
}

function inferredMenu(expressions, animator) {
  const choices = new Map();
  for (const layer of animator.layers) {
    for (const change of [...layer.entry, ...layer.any, ...[...layer.states.values()].flatMap(state => state.transitions)]) {
      if (change.mute) continue;
      for (const { parameter, mode, threshold } of change.conditions) {
        if (mode !== 6 || !Number.isInteger(threshold) || threshold < 1 || threshold > 255) continue;
        if (!choices.has(parameter)) choices.set(parameter, new Set());
        choices.get(parameter).add(threshold);
      }
    }
  }
  const items = [];
  for (const [parameter, { type }] of expressions) {
    if (!animator.parameters.has(parameter)) continue;
    const path = parameter.split('/').filter(Boolean);
    const name = path.pop();
    if (!name || path.length > MAX.menuDepth) continue;
    if (type === BOOL) items.push({ name, parameter, value: 1, menu: path });
    if (type === INT) for (const value of choices.get(parameter) ?? []) {
      items.push({ name: `${name} ${value}`, parameter, value, menu: path });
    }
    if (items.length > MAX.controls) throw LIMIT;
  }
  return items;
}

function readParameters(doc) {
  const all = list(doc.data.parameters);
  if (all.length > MAX.parameters) throw LIMIT;
  const found = new Map();
  for (const entry of all) {
    const name = text(entry?.name), type = num(entry?.valueType);
    if (!name || found.has(name)) continue;
    let defaultValue = num(entry.defaultValue ?? 0);
    if (!Number.isFinite(defaultValue)) defaultValue = 0;
    if (type === BOOL) defaultValue = defaultValue ? 1 : 0;
    found.set(name, { type, defaultValue, saved: !!entry.saved && !off(entry.saved), synced: !off(entry.networkSynced) });
  }
  return found;
}

// Toggles in menu order, one per parameter and value however often the menus repeat it.
function readMenu(root, expressions, linkedDoc, warn, radials) {
  const toggles = [], seen = new Set(), open = new Set();
  let budget = MAX.controls;
  const walk = (doc, path) => {
    const key = `${doc.guid}:${doc.id}`;
    if (open.has(key) || path.length > MAX.menuDepth) return warn('recursive-menu');
    open.add(key);
    for (const control of list(doc.data.controls)) {
      if (--budget < 0) throw LIMIT;
      const type = num(control?.type), name = text(control?.name);
      if (type === SUBMENU) {
        const next = linkedDoc(doc, control.subMenu, 114);
        if (next) walk(next, [...path, name]);
        else if (linked(control.subMenu)) warn('missing-menu');
        continue;
      }
      if (type === 203) radials.add(text(control.subParameters?.[0]?.name));
      if (type !== TOGGLE) { warn(type === BUTTON ? 'button' : 'puppet'); continue; }
      const parameter = text(control.parameter?.name), expression = expressions.get(parameter);
      if (!expression) { warn('unknown-parameter'); continue; }
      if (expression.type !== BOOL && expression.type !== INT) { warn('float-parameter'); continue; }
      let value = num(control.value ?? 1);
      if (!Number.isInteger(value) || value < 1 || value > 255) { warn('toggle-value'); continue; }
      if (expression.type === BOOL) value = 1;
      const id = `${parameter}\0${value}`;
      if (seen.has(id)) continue;
      seen.add(id);
      toggles.push({ name, menu: path, parameter, value });
    }
    open.delete(key);
  };
  walk(root, []);
  return toggles;
}

function readController(controller, linkedDoc) {
  const parameters = new Map(), driven = new Set(), clips = new Map(), sliders = new Set();
  let objects = MAX.objects, curves = MAX.curves;
  const spend = () => { if (--objects < 0) throw LIMIT; };

  for (const entry of list(controller.data.m_AnimatorParameters)) {
    spend();
    const name = text(entry?.m_Name), type = num(entry?.m_Type);
    const initial = num(type === A_BOOL ? entry?.m_DefaultBool : type === A_INT ? entry?.m_DefaultInt : entry?.m_DefaultFloat);
    if (name) parameters.set(name, { type, initial: Number.isFinite(initial) ? initial : 0 });
  }

  function readClip(doc) {
    const key = `${doc.guid}:${doc.id}`;
    if (clips.has(key)) return clips.get(key);
    const clip = { writes: new Map(), problem: undefined };
    clips.set(key, clip);
    const { data } = doc;
    for (const kind of ['m_RotationCurves', 'm_CompressedRotationCurves', 'm_EulerCurves', 'm_PositionCurves', 'm_ScaleCurves', 'm_PPtrCurves']) {
      if (list(data[kind]).length) clip.problem = 'unsupported-curve';
    }
    for (const entry of list(data.m_FloatCurves)) {
      if (--curves < 0) throw LIMIT;
      const property = text(entry?.attribute), target = text(entry?.path, 1000), kind = num(entry?.classID);
      const toggled = (property === 'm_IsActive' && kind === 1) || (property === 'm_Enabled' && (kind === 137 || kind === 23));
      const shape = kind === 137 && property.startsWith('blendShape.') && property.length > 11;
      if (!target || (!toggled && !shape)) { clip.problem = 'unsupported-curve'; continue; }
      const value = constant(entry.curve?.m_Curve);
      const write = { target, property, value };
      clip.writes.set(`${target}\0${property}`, write);
      if (value === undefined || (toggled && value !== 0 && value !== 1)) clip.problem = 'animated-curve';
    }
    return clip;
  }

  // What a state plays. `writes` also names everything a blend tree could change, so that other layers can be checked against it.
  function readMotion(doc, ref, others, depth = 0) {
    if (!linked(ref)) return { writes: new Map(), problem: undefined };
    const clip = linkedDoc(doc, ref, 74);
    if (clip) return readClip(clip);
    const tree = linkedDoc(doc, ref, 206);
    if (!tree) return { writes: new Map(), problem: 'missing-motion' };
    spend();
    const writes = new Map();
    others.add(tree.data.m_BlendParameter);
    others.add(tree.data.m_BlendParameterY);
    const children = list(tree.data.m_Childs);
    let radial = num(tree.data.m_BlendType) === 0 && children.length >= 2 && depth < 8;
    let previous = -Infinity;
    for (const child of children) {
      others.add(child?.m_DirectBlendParameter);
      if (depth >= 8) continue;
      const motion = readMotion(tree, child?.m_Motion, others, depth + 1);
      const threshold = num(child?.m_Threshold);
      if (!(threshold >= 0 && threshold <= 1 && threshold > previous) || !linked(child?.m_Motion) || motion.problem === 'missing-motion') radial = false;
      previous = threshold;
      for (const [key, write] of motion.writes) writes.set(key, write);
    }
    if (radial) sliders.add(text(tree.data.m_BlendParameter));
    return { writes, problem: 'blend-tree' };
  }

  function readLayer(layer, index) {
    const found = {
      index,
      // Unity plays the first layer at full weight whatever it says.
      weight: index === 0 ? 1 : num(layer?.m_DefaultWeight),
      additive: num(layer?.m_BlendingMode) === 1,
      masked: linked(layer?.m_Mask),
      used: new Set(), others: new Set(), states: new Map(), any: [], entry: [], initial: undefined,
      broken: false, nested: false, behaviours: false,
    };
    const behaviours = (doc, refs) => {
      for (const ref of list(refs)) {
        spend();
        found.behaviours = true;
        for (const entry of list(linkedDoc(doc, ref, 114)?.data.parameters)) driven.add(entry?.name);
      }
    };
    const transition = (doc, ref, type) => {
      spend();
      const item = linkedDoc(doc, ref, type);
      if (!item) return void (found.broken = true);
      const { data } = item;
      const conditions = list(data.m_Conditions).map(condition => {
        spend();
        const parameter = text(condition?.m_ConditionEvent);
        found.used.add(parameter);
        return { parameter, mode: num(condition?.m_ConditionMode), threshold: num(condition?.m_EventTreshold) };
      });
      return {
        conditions,
        target: linked(data.m_DstState) ? data.m_DstState.fileID : '',
        machine: linked(data.m_DstStateMachine),
        exit: !!num(data.m_IsExit),
        mute: !!num(data.m_Mute),
        solo: !!num(data.m_Solo),
        timed: !!num(data.m_HasExitTime),
        self: !off(data.m_CanTransitionToSelf),
      };
    };
    const transitions = (doc, refs, type) => list(refs).map(ref => transition(doc, ref, type)).filter(Boolean);

    const root = linkedDoc(controller, layer?.m_StateMachine, 1107);
    if (!root) return { ...found, broken: true };
    const machines = [root], visited = new Set([root.id]);
    for (const doc of machines) {
      spend();
      const { data } = doc;
      for (const child of list(data.m_ChildStateMachines)) {
        found.nested = true;
        const next = linkedDoc(doc, child?.m_StateMachine, 1107);
        if (!next) found.broken = true;
        else if (!visited.has(next.id)) { visited.add(next.id); machines.push(next); }
      }
      const any = transitions(doc, data.m_AnyStateTransitions, 1101);
      const entry = transitions(doc, data.m_EntryTransitions, 1109);
      transitions(doc, list(data.m_StateMachineTransitions).flatMap(pair => list(pair?.second)), 1109);
      behaviours(doc, data.m_StateMachineBehaviours);
      if (doc === root) Object.assign(found, { any, entry, initial: data.m_DefaultState?.fileID });
      for (const child of list(data.m_ChildStates)) {
        spend();
        const state = linkedDoc(doc, child?.m_State, 1102);
        if (!state) { found.broken = true; continue; }
        behaviours(state, state.data.m_StateMachineBehaviours);
        if (num(state.data.m_TimeParameterActive)) found.others.add(state.data.m_TimeParameter);
        found.states.set(state.id, {
          transitions: transitions(state, state.data.m_Transitions, 1101),
          defaults: !off(state.data.m_WriteDefaultValues),
          motion: readMotion(state, state.data.m_Motion, found.others),
        });
      }
    }
    return found;
  }

  const layers = list(controller.data.m_AnimatorLayers);
  if (layers.length > MAX.layers) throw LIMIT;
  const synced = layers.some(layer => num(layer?.m_SyncedLayerIndex) >= 0);
  return { parameters, driven, sliders, synced, layers: synced ? [] : layers.map(readLayer) };
}

// The one value a curve holds, or undefined when it moves.
function constant(keys) {
  const all = list(keys);
  if (!all.length) return;
  if (all.length > MAX.keys) throw LIMIT;
  const value = num(all[0]?.value);
  if (!Number.isFinite(value) || Math.abs(value) > 1e5) return;
  // Flat or stepped tangents between equal keys. Anything else bulges between them.
  const flat = slope => { const n = num(slope ?? 0); return n === 0 || n === Infinity || n === -Infinity; };
  for (let i = 1; i < all.length; i++) {
    if (num(all[i]?.value) !== value || !flat(all[i - 1].outSlope) || !flat(all[i].inSlope)) return;
  }
  return value;
}

// Where a layer comes to rest for given parameter values. Undefined when that depends on timing or never happens.
function createMachine(animator, expressions) {
  let work = MAX.work;
  const rest = name => expressions.get(name)?.defaultValue ?? animator.parameters.get(name)?.initial ?? 0;

  const passes = (transition, get) => transition.conditions.every(({ parameter, mode, threshold }) => {
    const type = animator.parameters.get(parameter)?.type;
    const value = get(parameter);
    if (mode === 1) return type === A_BOOL && value !== 0;
    if (mode === 2) return type === A_BOOL && value === 0;
    if (type !== A_INT && type !== A_FLOAT) return false;
    if (mode === 3) return value > threshold;
    if (mode === 4) return value < threshold;
    if (mode === 6) return value === threshold;
    return mode === 7 && value !== threshold;
  });

  function follow(layer, transition, get) {
    if (transition.exit) return enter(layer, get);
    if (transition.machine) return;
    return layer.states.get(transition.target);
  }

  function enter(layer, get) {
    const taken = usable(layer.entry).find(transition => passes(transition, get));
    if (!taken) return layer.states.get(layer.initial);
    // An entry transition back to the exit would never end.
    return taken.exit || taken.machine ? undefined : layer.states.get(taken.target);
  }

  function settle(layer, start, get) {
    const seen = new Set();
    for (let state = start; state && !seen.has(state);) {
      seen.add(state);
      work -= layer.any.length + state.transitions.length + 1;
      if (work < 0) throw LIMIT;
      const ready = [
        ...usable(layer.any).filter(t => passes(t, get) && (t.self || layer.states.get(t.target) !== state)),
        ...usable(state.transitions).filter(t => passes(t, get)),
      ];
      let taken = ready.find(t => !t.timed && t.conditions.length);
      if (!taken) {
        const timed = ready.filter(t => t.timed);
        if (!timed.length) return state;
        if (timed.some(t => t.target !== timed[0].target || t.exit !== timed[0].exit)) return;
        taken = timed[0];
      }
      const next = follow(layer, taken, get);
      if (next === state) return state;
      state = next;
    }
  }

  return { rest, enter, settle };
}

// Everything one parameter changes, by value (0 is off). Returns a warning code when it is not a plain switch.
function evaluate(name, values, expression, animator, { rest, enter, settle }) {
  if (animator.driven.has(name)) return 'driven-parameter';
  if (animator.layers.some(layer => layer.others.has(name))) return 'blend-tree';
  const own = animator.layers.filter(layer => layer.used.has(name));
  if (!own.length) return 'no-effect';
  if (values.length > MAX.values) return 'limit';
  for (const layer of own) {
    if (layer.broken) return 'broken-layer';
    if (layer.nested) return 'sub-state-machine';
    if (layer.used.size > 1) return 'shared-layer';
    if (layer.weight !== 1) return 'layer-weight';
    if (layer.additive) return 'additive-layer';
    if (layer.masked) return 'masked-layer';
    if (layer.behaviours) return 'state-behaviour';
  }
  const type = animator.parameters.get(name)?.type;
  if (expression.type === INT ? type !== A_INT : type !== A_BOOL && type !== A_INT && type !== A_FLOAT) return 'parameter-type';
  const domain = [0, ...values];
  if (!domain.includes(expression.defaultValue)) return 'unlisted-default';

  const writes = new Map();
  for (const layer of own) {
    const get = value => parameter => parameter === name ? value : rest(parameter);
    const states = domain.map(value => settle(layer, enter(layer, get(value)), get(value)));
    // The state must follow from the value alone, whichever state the switch is flipped from.
    if (states.some(state => !state) || domain.some((value, i) => states.some(from => settle(layer, from, get(value)) !== states[i]))) return 'ambiguous-state';
    const problem = states.find(state => state.motion.problem)?.motion.problem;
    if (problem) return problem;
    if (states.reduce((count, state) => count + state.motion.writes.size, 0) > MAX.curves) throw LIMIT;
    const keys = new Map(states.flatMap(state => [...state.motion.writes]));
    if (keys.size * domain.length > MAX.curves) throw LIMIT;
    for (const [key, { target, property }] of keys) {
      const missing = states.filter(state => !state.motion.writes.has(key));
      // Without write defaults a state that leaves a property alone keeps whatever came before.
      if (missing.some(state => !state.defaults)) return 'missing-value';
      const lower = writes.get(key);
      if (lower && (lower.missing || missing.length)) return 'overlapping-layers';
      const found = new Map(states.flatMap((state, i) => state.motion.writes.has(key) ? [[domain[i], state.motion.writes.get(key).value]] : []));
      writes.set(key, { target, property, values: found, missing: missing.length > 0, layer: layer.index });
    }
  }
  if (!writes.size || [...writes.values()].every(write => domain.every(value => write.values.get(value) === write.values.get(0)))) return 'no-effect';

  // Another layer at rest must not cover the switch, nor shine through where the switch leaves a property alone.
  for (const layer of animator.layers) {
    if (own.includes(layer) || !(layer.weight > 0)) continue;
    const state = layer.broken || layer.nested ? undefined : settle(layer, enter(layer, rest), rest);
    for (const candidate of state ? [state] : layer.states.values()) {
      for (const key of candidate.motion.writes.keys()) {
        const write = writes.get(key);
        if (write && (layer.index > write.layer || write.missing)) return 'overridden-target';
      }
    }
  }
  return writes;
}
