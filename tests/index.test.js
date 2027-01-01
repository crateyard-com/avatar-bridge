import { expect, test } from 'bun:test';
import { createReader, readAvatar } from 'avatar-bridge';

const root = 'a'.repeat(32), child = '0'.repeat(31) + '1', model = 'c'.repeat(32);
const instance = guid => `--- !u!1001 &1
PrefabInstance:
  m_SourcePrefab: {fileID: 100100000, guid: ${guid}, type: 3}
`;
const component = `--- !u!4 &-9007199254740993 stripped
Transform:
  m_CorrespondingSourceObject: {fileID: -9223372036854775807, guid: ${model}, type: 3}
--- !u!114 &-9007199254740992
MonoBehaviour:
  rootTransform: {fileID: -9007199254740993}
  integrationType: 1
  multiChildType: 0
  pull: 0.3
  spring: 0.6
  colliders: []
`;

test('a selected variant overrides the source without modifying another selection', () => {
  const read = createReader(new Map([[root, instance(child) + `  m_Modification:
    m_Modifications:
    - target: {fileID: -9007199254740992, guid: ${child}, type: 3}
      propertyPath: pull
      value: 0.7
      objectReference: {fileID: 0}
`], [child, component], ['other', component]]));
  const variant = read({ root, model });
  expect(variant.warnings).toEqual([]);
  expect(variant.dynamics.bones).toMatchObject([{ root: '@id:-9223372036854775807', pull: 0.7 }]);
  const source = read({ root: child, model, meta: '  fileIDToRecycleName:\n    -9223372036854775807: Tail\n' });
  expect(source.dynamics.bones).toMatchObject([{ root: 'Tail', pull: 0.3 }]);
});

test('an alias, duplicate id or cycle cannot inject another component', () => {
  for (const [text, warning] of [[component + component, 'reader-duplicate-id'], [instance(root), 'reader-repeated-prefab'],
    ['--- !u!114 &1\nMonoBehaviour:\n  values: &loop [*loop]\n', 'reader-invalid-object']]) {
    const result = readAvatar({ files: new Map([[root, text]]), root, model });
    expect(result.warnings).toContain(warning);
    expect(result.dynamics.bones).toEqual([]);
  }
});

test('an absent menu is reported, never inferred from unrelated files', () => {
  const text = `--- !u!114 &1
MonoBehaviour:
  m_Script: {fileID: 542108242, guid: 67cc4cb7839cd3741b63733d5adf0442, type: 3}
  customExpressions: 1
  expressionsMenu: {fileID: 11400000, guid: ${child}, type: 2}
`;
  const result = readAvatar({ files: new Map([[root, text], [model, component]]), root, model });
  expect(result.warnings).toContain('controls-missing-menu');
  expect(result.controls.toggles).toEqual([]);
  expect(result.dynamics.bones).toEqual([]);
});
