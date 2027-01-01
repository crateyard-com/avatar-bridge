// PhysBones and PhysBone colliders, read from saved component data only. Components are told apart by their serialized
// fields. Lengths, positions and rotations stay in the local space of the component's root transform. Dynamic Bones are
// restated as both (dynamic-bone.js), and give way to a PhysBone on the same root.

import { isDynamicBone, isDynamicCollider, toPhysBone, toPhysCollider } from './dynamic-bone.js';

const MAX_BONES = 256;
const MAX_COLLIDERS = 256;
const MAX_IGNORED = 256;
const MAX_BONE_COLLIDERS = 64;
const MAX_KEYS = 64;
const MAX_PARAMETER = 128;
const MAX_HOPS = 8;
const FAR = 1e6;

// name, SDK default, lowest, highest
const NUMBERS = [
  ['pull', 0.2, 0, 1], ['spring', 0.2, 0, 1], ['stiffness', 0.2, 0, 1], ['gravity', 0, -1, 1], ['gravityFalloff', 0, 0, 1],
  ['immobile', 0, 0, 1], ['radius', 0, 0, FAR], ['maxAngleX', 45, 0, 180], ['maxAngleZ', 45, 0, 180],
  ['grabMovement', 0.5, 0, 1], ['maxStretch', 0, 0, 5], ['maxSquish', 0, 0, 1], ['stretchMotion', 0, 0, 1],
];
// name, SDK default, highest
const CHOICES = [
  ['version', 0, 1], ['integrationType', 0, 1], ['multiChildType', 0, 2], ['immobileType', 0, 1], ['limitType', 0, 3],
  ['allowCollision', 1, 2], ['allowGrabbing', 1, 2], ['allowPosing', 1, 2],
];
const FLAGS = ['ignoreOtherPhysBones', 'snapToHand', 'isAnimated', 'resetWhenDisabled'];
const CURVES = [
  'pull', 'spring', 'stiffness', 'gravity', 'gravityFalloff', 'immobile', 'radius', 'maxAngleX', 'maxAngleZ',
  'limitRotationX', 'limitRotationY', 'limitRotationZ', 'maxStretch', 'maxSquish', 'stretchMotion',
].map((name) => `${name}Curve`);
const FILTERS = ['collisionFilter', 'grabFilter', 'poseFilter'];

const has = (data, ...names) => !!data && typeof data === 'object' && names.every((name) => Object.hasOwn(data, name));
export const isPhysBone = (data) => has(data, 'integrationType', 'multiChildType', 'pull', 'spring');
const isCollider = (data) => has(data, 'shapeType', 'insideBounds', 'radius', 'height');
const isSolid = (data) => isCollider(data) || isDynamicCollider(data);
const isSet = (ref) => !!ref?.fileID && String(ref.fileID) !== '0';
const list = (value) => (Array.isArray(value) ? value : []);
const number = (value) => (typeof value === 'number' || (typeof value === 'string' && value.trim()) ? Number(value) : NaN);
const flag = (value, fallback) => (value === undefined || value === null ? fallback : !(value === false || value === '' || Number(value) === 0));
const keyOf = (doc) => `${doc.guid}:${doc.id}`;

export function readDynamics(ctx) {
  const warn = (reason) => ctx.warn(`physics-${reason}`);
  const bones = [];
  const colliders = [];
  const indexes = new Map();
  const found = [];
  const dynamic = [];
  const shapes = new Map();

  for (const doc of list(ctx.components)) {
    if (isPhysBone(doc?.data)) found.push(doc);
    else if (isSolid(doc?.data)) shapes.set(keyOf(doc), doc);
    else if (isDynamicBone(doc?.data)) dynamic.push(doc);
  }

  const bounded = (value, fallback, low, high) => {
    if (value === undefined || value === null) return fallback;
    const read = number(value);
    if (Number.isFinite(read)) return Math.min(high, Math.max(low, read));
    warn('invalid-value');
    return fallback;
  };
  const choice = (value, fallback, high) => {
    if (value === undefined || value === null) return fallback;
    const read = number(value);
    if (Number.isInteger(read) && read >= 0 && read <= high) return read;
    warn('invalid-value');
    return fallback;
  };
  const vector = (value) => ({ x: bounded(value?.x, 0, -FAR, FAR), y: bounded(value?.y, 0, -FAR, FAR), z: bounded(value?.z, 0, -FAR, FAR) });
  const rotation = (value) => {
    const { x, y, z } = vector(value);
    const w = bounded(value?.w, 1, -FAR, FAR);
    const length = Math.hypot(x, y, z, w);
    return length > 1e-6 ? { x: x / length, y: y / length, z: z / length, w: w / length } : { x: 0, y: 0, z: 0, w: 1 };
  };
  // Every DynamicsUsageFlags bit is set in -1, which is also what files from before the flags mean.
  const mask = (value) => (Number.isInteger(number(value)) ? number(value) | 0 : -1);

  // An infinite slope is a stepped key. JSON has no infinity, so it travels as a flag.
  const slope = (value) => {
    const read = number(value);
    if (Number.isFinite(read)) return [Math.min(FAR, Math.max(-FAR, read)), false];
    return [0, Math.abs(read) === Infinity];
  };
  const curve = (value) => {
    const keys = list(value?.m_Curve);
    if (keys.length > MAX_KEYS) {
      warn('curve-too-long');
      return [];
    }
    const made = [];
    for (const key of keys) {
      const time = number(key?.time);
      const height = number(key?.value);
      if (!Number.isFinite(time) || !Number.isFinite(height)) {
        warn('curve-invalid');
        return [];
      }
      const [inTangent, inStep] = slope(key.inSlope);
      const [outTangent, outStep] = slope(key.outSlope);
      made.push({
        time: Math.min(FAR, Math.max(-FAR, time)), value: Math.min(FAR, Math.max(-FAR, height)),
        inTangent, outTangent, inStep, outStep,
        inWeight: bounded(key.inWeight, 0, 0, 1), outWeight: bounded(key.outWeight, 0, 0, 1),
        weightedMode: choice(key.weightedMode, 0, 3),
      });
    }
    return made;
  };

  // Without a root transform, a component works on its own object.
  const rootOf = (doc) => ctx.target(doc, isSet(doc.data.rootTransform) ? doc.data.rootTransform : doc.data.m_GameObject);

  const globalFlags = (data) => bounded(data.globalCollisionFlags, 0, -0x80000000, 0xffffffff) | 0;
  // Colliders saved before the global collision switch kept it in the flags.
  const globalMode = (data) => {
    if (number(data._globalCollisionSerializationVersion) >= 1) return choice(data.globalCollision, 0, 2);
    const flags = globalFlags(data);
    return flags === -1 ? 1 : flags === 0 ? 0 : 2;
  };

  const readCollider = (data, root) => ({
    root,
    enabled: flag(data.m_Enabled, true),
    shapeType: choice(data.shapeType, 0, 2),
    radius: bounded(data.radius, 0.5, 0, FAR),
    height: bounded(data.height, 2, 0, FAR),
    position: vector(data.position),
    rotation: rotation(data.rotation),
    insideBounds: flag(data.insideBounds, false),
    bonesAsSpheres: flag(data.bonesAsSpheres, false),
    globalCollision: globalMode(data),
    globalCollisionAllowSelf: flag(data.globalCollisionAllowSelf, true),
    globalCollisionAllowOthers: flag(data.globalCollisionAllowOthers, true),
    globalCollisionFlags: globalFlags(data),
  });

  const colliderIndex = (doc) => {
    const key = keyOf(doc);
    let at = indexes.get(key);
    if (at !== undefined) return at;
    at = -1;
    if (colliders.length >= MAX_COLLIDERS) warn('too-many-colliders');
    else {
      const root = rootOf(doc);
      if (root) at = colliders.push(readCollider(isCollider(doc.data) ? doc.data : toPhysCollider(doc.data, warn), root)) - 1;
      else warn('collider-target-missing');
    }
    indexes.set(key, at);
    return at;
  };

  // A collider inside a nested prefab is referenced through a stand-in that names its source.
  const colliderAt = (doc, ref) => {
    let item = ctx.resolve(doc, ref);
    for (let hop = 0; item && hop < MAX_HOPS && !isSolid(item.data) && isSet(item.data?.m_CorrespondingSourceObject); hop++) {
      item = ctx.resolve(item, item.data.m_CorrespondingSourceObject);
    }
    if (!item) warn('collider-missing');
    else if (!isSolid(item.data)) warn('collider-invalid');
    // Only the copy in the selected hierarchy carries the prefab's overrides.
    else if (!shapes.has(keyOf(item))) warn('collider-missing');
    else return shapes.get(keyOf(item));
  };

  const readBone = (doc) => {
    const { data } = doc;
    const root = rootOf(doc);
    if (!root) return warn('root-missing');

    const ignore = new Set();
    const ignored = list(data.ignoreTransforms);
    if (ignored.length > MAX_IGNORED) warn('too-many-ignored');
    for (const ref of ignored.slice(0, MAX_IGNORED)) {
      if (!isSet(ref)) continue;
      const name = ctx.target(doc, ref);
      if (name) ignore.add(name);
      else warn('ignore-missing');
    }

    const touched = new Set();
    const refs = list(data.colliders);
    if (refs.length > MAX_BONE_COLLIDERS) warn('too-many-colliders');
    for (const ref of refs.slice(0, MAX_BONE_COLLIDERS)) {
      if (!isSet(ref)) continue;
      const shape = colliderAt(doc, ref);
      const at = shape ? colliderIndex(shape) : -1;
      if (at >= 0) touched.add(at);
    }

    const bone = { root, ignore: [...ignore], colliders: [...touched], enabled: flag(data.m_Enabled, true) };
    for (const [name, fallback, low, high] of NUMBERS) bone[name] = bounded(data[name], fallback, low, high);
    for (const [name, fallback, high] of CHOICES) bone[name] = choice(data[name], fallback, high);
    for (const name of FLAGS) bone[name] = flag(data[name], false);
    for (const name of CURVES) bone[name] = curve(data[name]);
    for (const name of FILTERS) {
      const filter = data[name];
      bone[name] = { allowSelf: flag(filter?.allowSelf, true), allowOthers: flag(filter?.allowOthers, true), contentTypes: mask(filter?.contentTypes) };
    }
    bone.endpointPosition = vector(data.endpointPosition);
    bone.limitRotation = vector(data.limitRotation);
    const parameter = String(data.parameter ?? '');
    const usable = parameter.length <= MAX_PARAMETER && !/[\x00-\x1f]/.test(parameter);
    if (!usable) warn('parameter-invalid');
    bone.parameter = usable ? parameter : '';
    if (ctx.pcOnly?.has(keyOf(doc))) bone.pcOnly = true;
    bones.push(bone);
  };

  if (found.length > MAX_BONES) warn('too-many-bones');
  for (const doc of found.slice(0, MAX_BONES)) readBone(doc);

  // A bone swings only once: a PhysBone comes first, then a Dynamic Bone that is switched on.
  const taken = new Set(bones.map(({ root }) => root));
  const readDynamicBone = (doc) => {
    const refs = [doc.data.m_Root, ...list(doc.data.m_Roots)].filter(isSet);
    if (!refs.length && isSet(doc.data.m_GameObject)) refs.push(doc.data.m_GameObject);
    if (!refs.length) return warn('root-missing');
    if (refs.length > MAX_BONES) warn('too-many-bones');
    let converted;
    for (const ref of refs.slice(0, MAX_BONES)) {
      const root = ctx.target(doc, ref);
      if (!root) warn('root-missing');
      else if (taken.has(root)) warn('dynamic-bone-duplicate');
      else if (bones.length >= MAX_BONES) return warn('too-many-bones');
      else {
        taken.add(root);
        converted ??= toPhysBone(doc.data, warn);
        readBone({ ...doc, data: { ...converted, rootTransform: ref } });
      }
    }
  };
  const on = (doc) => flag(doc.data.m_Enabled, true);
  for (const doc of dynamic.sort((a, b) => on(b) - on(a))) readDynamicBone(doc);

  // A global collider works on other people's PhysBones, so it matters even when nothing here lists it.
  for (const doc of shapes.values()) if (isCollider(doc.data) && globalMode(doc.data) !== 0) colliderIndex(doc);
  return { bones, colliders };
}
