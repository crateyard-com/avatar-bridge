import { describe, expect, test } from 'bun:test';
import { linksIn, readAddedObjects } from 'avatar-bridge';

const MODEL = 'a'.repeat(32), SCENE = 'b'.repeat(32), OUTER = 'c'.repeat(32);
const classId = (name) => new Bun.CryptoHasher('md4').update(`s\0\0\0${name}`).digest().readInt32LE(0);
const constraint = `{fileID: ${classId('VRC.SDK3.Dynamics.Constraint.ComponentsVRCParentConstraint')}, guid: 58e2f01a24261a14cb82e6d3399e8b16, type: 3}`;
const contact = `{fileID: ${classId('VRC.SDK3.Dynamics.Contact.ComponentsVRCContactReceiver')}, guid: 80f1b8067b0760e4bb45023bc2e9de66, type: 3}`;
const yaml = (...objects) => `%YAML 1.1\n%TAG !u! tag:unity3d.com,2011:\n${objects.join('')}`;
const bone = (id, source, guid = MODEL, type = 4) => `--- !u!${type} &${id} stripped\nTransform:\n  m_CorrespondingSourceObject: {fileID: ${source}, guid: ${guid}, type: 3}\n  m_PrefabInstance: {fileID: 99}\n`;
const object = (id, name, transform, father, parts = []) => `--- !u!1 &${id}\nGameObject:\n  m_Component:\n${[transform, ...parts].map((part) => `  - component: {fileID: ${part}}\n`).join('')}  m_Name: ${name}\n--- !u!4 &${transform}\nTransform:\n  m_GameObject: {fileID: ${id}}\n  m_Children: []\n  m_Father: {fileID: ${father}}\n`;
const script = (id, owner, kind, rest) => `--- !u!114 &${id}\nMonoBehaviour:\n  m_GameObject: {fileID: ${owner}}\n  m_Script: ${kind}\n${rest}`;

describe('readAddedObjects', () => {
  test('attaches only the accessory instances on the avatar, with their scale and safe components', () => {
    const station = `{fileID: ${classId('VRC.SDK3.Avatars.ComponentsVRCStation')}, guid: 67cc4cb7839cd3741b63733d5adf0442, type: 3}`;
    const instance = (id, parent) => `--- !u!1001 &${id}
PrefabInstance:
  m_Modification:
    m_TransformParent: {fileID: ${parent}}
    m_Modifications:
    - target: {fileID: 11, guid: ${OUTER}, type: 3}
      propertyPath: m_LocalScale.y
      value: 1.25
      objectReference: {fileID: 0}
  m_SourcePrefab: {fileID: 100100000, guid: ${OUTER}, type: 3}
`;
    const seat = object(10, 'Seat', 11, 0, [12, 13, 14]).replace('  m_Children:', '  m_LocalScale: {x: 1, y: 1, z: 1}\n  m_Children:');
    const { groups } = readAddedObjects([
      { guid: SCENE, text: yaml(bone(40, 400000), instance(50, 40), instance(51, 0)) },
      { guid: OUTER, attachment: true, text: yaml(seat, script(12, 10, station, ''), '--- !u!65 &13\nBoxCollider:\n  m_GameObject: {fileID: 10}\n', script(14, 10, `{fileID: 11500000, guid: ${OUTER}, type: 3}`, '  unsafe: 1\n')) },
    ], MODEL);
    expect(groups).toMatchObject([{ parent: '', name: 'Seat' }]);
    expect(groups[0].prefab).toContain('m_LocalScale: {x: 1, y: 1.25, z: 1}');
    expect(groups[0].prefab).toContain(station);
    expect(groups[0].prefab).toContain('BoxCollider:');
    expect(groups[0].prefab).not.toContain('unsafe');
  });
  test('keeps an item with its constraint and remembers the bones it follows', () => {
    const sources = '  TargetTransform: {fileID: 0}\n  Sources:\n    source0:\n      SourceTransform: {fileID: 50}\n      Weight: 0.3300001\n    source1:\n      SourceTransform: {fileID: 11}\n      Weight: 1\n';
    const { groups, kinds } = readAddedObjects([{ guid: SCENE, text: yaml(bone(40, 111), bone(50, 222), object(10, 'Sword', 11, 40, [12, 13]), script(12, 10, constraint, sources), script(13, 10, `{fileID: 11500000, guid: ${OUTER}, type: 3}`, '  code: 1\n')) }], MODEL);
    expect(kinds).toEqual(['constraints']);
    expect(groups).toHaveLength(1);
    expect(groups[0]).toMatchObject({ parent: '@id:111', name: 'Sword', links: [{ object: '12', property: 'Sources.source0.SourceTransform', target: '@id:222' }] });
    // Its link to itself stays, the numbers are untouched, and the unknown script is gone with its entry.
    expect(groups[0].prefab).toContain('source1:\n      SourceTransform: {fileID: 11}');
    expect(groups[0].prefab).toContain('Weight: 0.3300001');
    expect(groups[0].prefab).not.toContain('&13');
    expect(groups[0].prefab).not.toContain('fileID: 13');
    expect(groups[0].prefab).toContain('m_Father: {fileID: 0}');
  });

  test('keeps a touch reaction that sits on a bone itself', () => {
    const { groups } = readAddedObjects([{ guid: SCENE, text: yaml(bone(40, 333, MODEL, 1), bone(50, 222), script(12, 40, contact, '  rootTransform: {fileID: 50}\n  radius: 0.05\n')) }], MODEL);
    expect(groups).toHaveLength(1);
    expect(groups[0]).toMatchObject({ parent: '@id:333', onto: true, links: [{ object: '12', property: 'rootTransform', target: '@id:222' }] });
    expect(groups[0].prefab).toContain('radius: 0.05');
  });

  test('finds the bone through a prefab inside a prefab', () => {
    const outer = yaml(bone(70, 40, SCENE), object(10, 'Bell', 11, 70, [12]), '--- !u!82 &12\nAudioSource:\n  m_GameObject: {fileID: 10}\n  m_Volume: 0.5\n');
    const { groups } = readAddedObjects([{ guid: OUTER, text: outer }, { guid: SCENE, text: yaml(bone(40, 111)) }], MODEL);
    expect(groups.map(({ parent, name }) => [parent, name])).toEqual([['@id:111', 'Bell']]);
  });

  test('leaves alone what is not on the avatar, and objects with nothing to keep', () => {
    const light = (id, owner) => `--- !u!108 &${id}\nLight:\n  m_GameObject: {fileID: ${owner}}\n`;
    const { groups } = readAddedObjects([{ guid: SCENE, text: yaml(bone(40, 111), object(10, 'Sun', 11, 0, [12]), light(12, 10), object(20, 'Empty', 21, 40)) }], MODEL);
    expect(groups).toEqual([]);
  });
});

test('linksIn names a setting the way Unity does', () => {
  const body = 'MonoBehaviour:\n  one: {fileID: 1}\n  list:\n  - {fileID: 2}\n  - {fileID: 3}\n  items:\n  - bone: {fileID: 4}\n    weight: 1\n  - weight: 2\n    bone: {fileID: 5}\n  after: {fileID: 6}\n  none: {fileID: 0}\n';
  expect(linksIn(body).map(({ property, id }) => [property, id])).toEqual([
    ['one', '1'], ['list.Array.data[0]', '2'], ['list.Array.data[1]', '3'], ['items.Array.data[0].bone', '4'], ['items.Array.data[1].bone', '5'], ['after', '6'],
  ]);
});
