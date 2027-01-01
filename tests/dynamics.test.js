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
      doc('3', { m_Root: ref('1'), m_Damping: 0.1, m_Elasticity: 0.1 }),
    ]);
    expect(bones).toHaveLength(1);
    expect(bones[0]).toMatchObject({ pull: 0.2, limitType: 0, ignore: [], colliders: [], pullCurve: [] });
    expect(new Set(warnings)).toEqual(new Set([
      'physics-dynamic-bone-unsupported', 'physics-root-missing', 'physics-ignore-missing', 'physics-collider-missing',
      'physics-collider-invalid', 'physics-invalid-value', 'physics-curve-invalid',
    ]));
  });
});
