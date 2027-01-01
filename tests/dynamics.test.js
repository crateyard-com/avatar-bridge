import { describe, expect, test } from 'bun:test';
import { readDynamics } from '../src/dynamics.js';

const ref = (fileID) => ({ fileID });
const doc = (id, data, guid = 'a') => ({ guid, id, type: 114, data });
const bone = (id, data = {}) => doc(id, { m_GameObject: ref('10'), integrationType: 0, multiChildType: 0, pull: 0.5, spring: 0.4, ...data });
const collider = (id, data = {}) => doc(id, { m_GameObject: ref('20'), shapeType: 1, insideBounds: 0, radius: 0.1, height: 0.4, ...data });
const names = { 10: 'Tail', 11: 'Ribbon', 20: 'Hips', 21: 'Chest' };

function read(components, extra = []) {
  const warnings = [];
  const docs = new Map([...components, ...extra].map((item) => [item.id, item]));
  const result = readDynamics({
    components,
    resolve: (_, to) => docs.get(to.fileID),
    target: (_, to) => names[to?.fileID] ?? '',
    warn: (code) => warnings.push(code),
  });
  return { ...result, warnings };
}

describe('readDynamics', () => {
  test('uses the own object without a root and keeps ignored branches', () => {
    const { bones, warnings } = read([bone('1', { rootTransform: ref('0'), ignoreTransforms: [ref('0'), ref('11'), ref('11')] })]);
    expect(bones[0].root).toBe('Tail');
    expect(bones[0].ignore).toEqual(['Ribbon']);
    expect(warnings).toEqual([]);
  });

  test('shares a collider between bones and keeps only listed or global ones', () => {
    const { bones, colliders } = read([
      bone('1', { colliders: [ref('2'), ref('0')] }),
      bone('3', { colliders: [ref('2')] }),
      collider('2', { rootTransform: ref('21'), rotation: { x: 0, y: 0, z: 0, w: 2 } }),
      collider('4'),
      collider('5', { globalCollisionFlags: -1 }),
      collider('6', { _globalCollisionSerializationVersion: 1, globalCollision: 0, globalCollisionFlags: -1 }),
    ]);
    expect(bones.map((item) => item.colliders)).toEqual([[0], [0]]);
    expect(colliders.map((item) => [item.root, item.globalCollision])).toEqual([['Chest', 0], ['Hips', 1]]);
    expect(colliders[0].rotation).toEqual({ x: 0, y: 0, z: 0, w: 1 });
  });

  test('follows a nested prefab stand-in to the scoped collider', () => {
    const standIn = doc('7', { m_CorrespondingSourceObject: ref('2') });
    const { bones, colliders, warnings } = read([bone('1', { colliders: [ref('7')] }), collider('2')], [standIn]);
    expect(bones[0].colliders).toEqual([0]);
    expect(colliders).toHaveLength(1);
    expect(warnings).toEqual([]);
  });

  test('fills the defaults of an early version and reads stepped curves', () => {
    const key = { time: 0, value: 1, inSlope: 'Infinity', outSlope: -2 };
    const [item] = read([bone('1', { pullCurve: { m_Curve: [key] }, springCurve: { m_Curve: [] } })]).bones;
    expect([item.version, item.allowCollision, item.maxAngleX, item.grabMovement]).toEqual([0, 1, 45, 0.5]);
    expect(item.collisionFilter).toEqual({ allowSelf: true, allowOthers: true, contentTypes: -1 });
    expect(item.pullCurve[0]).toMatchObject({ inStep: true, inTangent: 0, outStep: false, outTangent: -2 });
    expect(item.springCurve).toEqual([]);
  });

  test('keeps forces, limits, permissions and the parameter in range', () => {
    const [item] = read([bone('1', {
      version: 1, gravity: -4, maxStretch: 9, limitType: 3, allowGrabbing: 2, grabFilter: { allowSelf: 0, allowOthers: 1 },
      endpointPosition: { x: 0, y: 0.1, z: 0 }, ignoreOtherPhysBones: 1, parameter: 'Tail',
    })]).bones;
    expect(item).toMatchObject({
      version: 1, gravity: -1, maxStretch: 5, limitType: 3, allowGrabbing: 2, ignoreOtherPhysBones: true, parameter: 'Tail',
      endpointPosition: { x: 0, y: 0.1, z: 0 }, grabFilter: { allowSelf: false, allowOthers: true, contentTypes: -1 },
    });
  });

  test('reports what it cannot resolve or understand', () => {
    const { bones, warnings } = read([
      bone('1', { rootTransform: ref('99') }),
      bone('2', { pull: 'much', limitType: 8, ignoreTransforms: [ref('99')], colliders: [ref('98'), ref('2')], pullCurve: { m_Curve: [{}] } }),
      doc('3', { m_Root: ref('0'), m_Damping: 0.1, m_Elasticity: 0.1 }),
    ]);
    expect(bones).toHaveLength(1);
    expect(bones[0]).toMatchObject({ pull: 0.2, limitType: 0, ignore: [], colliders: [], pullCurve: [] });
    expect(new Set(warnings)).toEqual(new Set([
      'physics-root-missing', 'physics-ignore-missing', 'physics-collider-missing',
      'physics-collider-invalid', 'physics-invalid-value', 'physics-curve-invalid',
    ]));
  });
});

const dynamicBone = (id, data = {}) => doc(id, { m_GameObject: ref('10'), m_Root: ref('10'), m_Damping: 0.2, m_Elasticity: 0.3, ...data });
const dynamicCollider = (id, data = {}) => doc(id, { m_GameObject: ref('20'), m_Direction: 1, m_Center: { x: 0, y: 0, z: 0 }, m_Bound: 0, m_Radius: 0.1, m_Height: 0, ...data });

describe('Dynamic Bone', () => {
  test('uses the host object only when there is no explicit root', () => {
    const { bones } = read([dynamicBone('1', { m_Root: ref('0') })]);
    expect(bones.map(bone => bone.root)).toEqual(['Tail']);
    expect(read([dynamicBone('1', { m_Root: ref('99') })]).bones).toEqual([]);
  });

  test('reads exactly like the PhysBone it stands for, once for each root', () => {
    const converted = read([
      dynamicBone('1', {
        m_Roots: [ref('11')], m_Stiffness: 0.4, m_Inert: 0.6, m_Radius: 0.05, m_Gravity: { x: 0, y: -0.05, z: 0 },
        m_EndOffset: { x: 0, y: 0.1, z: 0 }, m_Exclusions: [ref('21')], m_Colliders: [ref('2')],
      }),
      dynamicCollider('2'),
    ]);
    const native = (id, root) => bone(id, {
      rootTransform: ref(root), pull: 0.3, spring: 0.8, stiffness: 0.4, immobile: 0.6, radius: 0.05, gravity: 0.5, limitType: 0,
      endpointPosition: { x: 0, y: 0.1, z: 0 }, ignoreTransforms: [ref('21')], colliders: [ref('2')],
    });
    const expected = read([
      native('1', '10'), native('3', '11'),
      collider('2', { shapeType: 0, height: 0, bonesAsSpheres: 1, _globalCollisionSerializationVersion: 1, globalCollision: 0 }),
    ]);
    expect(converted.bones).toEqual(expected.bones);
    expect(converted.colliders).toEqual(expected.colliders);
    expect(converted.warnings).toEqual(['physics-dynamic-bone-approximated']);
  });

  test('gives way to a PhysBone on the same root, and to a Dynamic Bone that is switched on', () => {
    const { bones, colliders, warnings } = read([
      dynamicBone('1', { m_Colliders: [ref('5')] }),
      bone('2', { pull: 0.9 }),
      dynamicBone('3', { m_Root: ref('11'), m_Elasticity: 0.1, m_Enabled: 0 }),
      dynamicBone('4', { m_Root: ref('11'), m_Elasticity: 0.7 }),
      dynamicCollider('5'),
    ]);
    expect(bones.map(({ root, pull }) => [root, pull])).toEqual([['Tail', 0.9], ['Ribbon', 0.7]]);
    expect(colliders).toEqual([]);
    expect(warnings).toContain('physics-dynamic-bone-duplicate');
  });

  test('keeps damping along the chain when restating it as spring', () => {
    const key = (time, value) => ({ time, value, inSlope: 1, outSlope: 'Infinity' });
    const [item] = read([dynamicBone('1', { m_Damping: 0.5, m_DampingDistrib: { m_Curve: [key(0, 0.4), key(1, 1)] } })]).bones;
    expect(item.spring).toBeCloseTo(0.8);
    expect(item.springCurve.map(({ value }) => value * item.spring)).toEqual([expect.closeTo(0.8), expect.closeTo(0.5)]);
    expect(item.springCurve[0].inTangent * item.spring).toBeCloseTo(-0.5);
    expect(item.springCurve[0].outStep).toBe(true);
  });

  test('turns colliders to their axis and keeps inside bounds and planes', () => {
    const plane = (id, data) => doc(id, { m_GameObject: ref('20'), m_Direction: 1, m_Center: { x: 0, y: 0, z: 0 }, m_Bound: 0, ...data });
    const { colliders, warnings } = read([
      dynamicBone('1', { m_Colliders: ['2', '3', '4', '5'].map(ref) }),
      dynamicCollider('2', { m_Direction: 0, m_Height: 0.5, m_Bound: 1 }),
      dynamicCollider('3', { m_Direction: 2, m_Height: 0.5, m_Radius2: 0.3 }),
      plane('4', { m_Direction: 0 }),
      plane('5', { m_Bound: 1 }),
    ]);
    // Where each collider's own up axis points after its rotation.
    const up = ({ rotation: { x, y, z, w } }) => [2 * (x * y - w * z), 1 - 2 * (x * x + z * z), 2 * (y * z + w * x)].map((part) => Math.round(part) + 0);
    expect(colliders.map((item) => [item.shapeType, item.insideBounds, up(item)])).toEqual([
      [1, true, [1, 0, 0]], [1, false, [0, 0, 1]], [2, false, [1, 0, 0]], [2, false, [0, -1, 0]],
    ]);
    expect(colliders[1].radius).toBeCloseTo(0.2);
    expect(warnings).toContain('physics-dynamic-bone-collider-approximated');
  });

  test('names each setting that a PhysBone cannot keep', () => {
    const { bones, warnings } = read([dynamicBone('1', {
      m_Gravity: { x: 0.1, y: 0, z: 0 }, m_Force: { x: 0, y: 1, z: 0 }, m_Friction: 0.5, m_FreezeAxis: 1, m_BlendWeight: 0.5,
      m_DistantDisable: 1, m_RadiusDistrib: { m_Curve: [{ time: 0, value: 1 }] }, m_EndLength: 1, m_EndOffset: { x: 1, y: 0, z: 0 },
    })]);
    expect(bones[0].endpointPosition).toEqual({ x: 0, y: 0.05, z: 0 });
    expect(new Set(warnings)).toEqual(new Set([
      'approximated', 'gravity', 'force', 'friction', 'freeze-axis', 'blend-weight', 'distance-disable', 'distribution', 'end-length',
    ].map((code) => `physics-dynamic-bone-${code}`)));
  });
});
