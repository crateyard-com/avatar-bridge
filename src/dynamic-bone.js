// Saved Dynamic Bone settings, restated as the settings of a PhysBone and its colliders, so dynamics.js reads both the
// same way. Components are told apart by their serialized fields. Each loss of fidelity has a warning of its own.

// The length given to a tip that was saved as a share of the last bone's length, which the settings do not hold.
const END_LENGTH_TIP = 0.05;
const HALF = Math.SQRT1_2;
// Turns the up axis of a PhysBone collider onto X, Y or Z, and for planes onto the opposite way too.
const ALONG = [{ x: 0, y: 0, z: -HALF, w: HALF }, { x: 0, y: 0, z: 0, w: 1 }, { x: HALF, y: 0, z: 0, w: HALF }];
const AGAINST = [{ x: 0, y: 0, z: HALF, w: HALF }, { x: 1, y: 0, z: 0, w: 0 }, { x: -HALF, y: 0, z: 0, w: HALF }];
const DISTRIBUTIONS = ['m_DampingDistrib', 'm_ElasticityDistrib', 'm_StiffnessDistrib', 'm_InertDistrib', 'm_FrictionDistrib', 'm_RadiusDistrib'];

const has = (data, ...names) => !!data && typeof data === 'object' && names.every((name) => Object.hasOwn(data, name));
export const isDynamicBone = (data) => has(data, 'm_Damping', 'm_Elasticity') && (has(data, 'm_Root') || has(data, 'm_Roots'));
/** Sphere, capsule and plane colliders. Only planes have no radius. */
export const isDynamicCollider = (data) => has(data, 'm_Direction', 'm_Center') && (has(data, 'm_Bound') || has(data, 'm_Radius'));

const clamp = (value) => Math.min(1, Math.max(0, value));
const isNonZero = (vector) => !!(Number(vector?.x) || Number(vector?.y) || Number(vector?.z));

// A PhysBone has spring times its curve, but Dynamic Bone has one minus damping times its curve. The same line is kept
// by moving the keys, with the highest of them as the spring.
function springOf(data) {
  const saved = data.m_Damping ?? 0.1, damping = Number(saved);
  const spring = Number.isFinite(damping) ? 1 - damping : saved;
  const keys = data.m_DampingDistrib?.m_Curve;
  // A curve that cannot be restated goes through as it is, so the reader reports what is wrong with it.
  if (!Array.isArray(keys) || !keys.length || keys.length > 64 || !keys.every((key) => Number.isFinite(Number(key?.value)))) {
    return { spring, springCurve: data.m_DampingDistrib };
  }
  if (!(damping > 0)) return { spring };
  const values = keys.map((key) => clamp(1 - damping * Number(key.value))), base = Math.max(...values);
  if (!base) return { spring: 0 };
  const slope = (value) => (-damping * Number(value)) / base;
  return {
    spring: base,
    springCurve: { m_Curve: keys.map((key, at) => ({ ...key, value: values[at] / base, inSlope: slope(key.inSlope), outSlope: slope(key.outSlope) })) },
  };
}

/** PhysBone settings without a root, which differs for each of the roots of one Dynamic Bone. */
export function toPhysBone(data, warn) {
  const report = (reason) => warn(`dynamic-bone-${reason}`);
  report('approximated');
  const down = Number(data.m_Gravity?.y ?? 0);
  if (Number(data.m_Gravity?.x) || Number(data.m_Gravity?.z) || Math.abs(down) > 0.1) report('gravity');
  if (isNonZero(data.m_Force)) report('force');
  if (Number(data.m_Friction) > 0) report('friction');
  if (Number(data.m_FreezeAxis) > 0) report('freeze-axis');
  if (Number(data.m_BlendWeight ?? 1) !== 1) report('blend-weight');
  if (Number(data.m_DistantDisable) > 0) report('distance-disable');
  if (DISTRIBUTIONS.some((name) => data[name]?.m_Curve?.length)) report('distribution');
  // A length takes the place of the offset, and points on from the last bone.
  const byLength = Number(data.m_EndLength) > 0;
  if (byLength) report('end-length');

  return {
    m_GameObject: data.m_GameObject,
    m_Enabled: data.m_Enabled,
    ignoreTransforms: data.m_Exclusions,
    colliders: data.m_Colliders,
    // The numbers VRChat's own converter uses.
    integrationType: 0,
    multiChildType: 0,
    pull: data.m_Elasticity ?? 0.1,
    ...springOf(data),
    stiffness: data.m_Stiffness ?? 0.1,
    // 0 - 0 is 0, where -0 would not be.
    gravity: 0 - down * 10,
    immobile: data.m_Inert ?? 0,
    radius: data.m_Radius ?? 0,
    limitType: 0,
    endpointPosition: byLength ? { x: 0, y: END_LENGTH_TIP, z: 0 } : data.m_EndOffset,
    pullCurve: data.m_ElasticityDistrib,
    stiffnessCurve: data.m_StiffnessDistrib,
    immobileCurve: data.m_InertDistrib,
    radiusCurve: data.m_RadiusDistrib,
  };
}

export function toPhysCollider(data, warn) {
  const saved = Number(data.m_Direction ?? 1), axis = ALONG[saved] ? saved : 1;
  const inside = Number(data.m_Bound) === 1;
  const plane = !Object.hasOwn(data, 'm_Radius');
  let radius = data.m_Radius, height = data.m_Height ?? 0, shapeType = 2;
  if (!plane) {
    shapeType = Number(height) > 2 * Number(radius) ? 1 : 0;
    const other = Number(data.m_Radius2);
    // A capsule with two sizes of ends gets one size between them.
    if (other > 0 && other !== Number(radius)) {
      warn('dynamic-bone-collider-approximated');
      radius = (Number(radius) + other) / 2;
    }
  }
  return {
    m_GameObject: data.m_GameObject,
    m_Enabled: data.m_Enabled,
    shapeType,
    radius,
    height,
    position: data.m_Center,
    // A plane keeps bones on one side, so an inside bound turns it round.
    rotation: (plane && inside ? AGAINST : ALONG)[axis],
    insideBounds: !plane && inside,
    // Dynamic Bone collides its joints, not the length between them.
    bonesAsSpheres: true,
    _globalCollisionSerializationVersion: 1,
    globalCollision: 0,
  };
}
