import { describe, expect, it } from 'bun:test';
import { matchMaterial, parseMaterial } from './index.js';

const LILTOON = 'df12117ecd77c31469c224178886498e', OUTLINE = 'efa77a80ca0344749b4f19fdd5891cbe';
const CUTOUT = '85d6126cae43b6847aff4b13f4adb8ec', TRANSPARENT = '165365ab7100a044ca85fc8c33548a62';
const picture = (letter) => letter.repeat(32);
const material = ({ guid = picture('9'), textures = {}, floats = {}, colors = {}, keywords = [], tags = {}, queue = -1 } = {}) => `%YAML 1.1
--- !u!21 &2100000
Material:
  serializedVersion: 8
  m_Name: Coat
  m_Shader: {fileID: 4800000, guid: ${guid}, type: 3}
  m_ValidKeywords:${keywords.length ? keywords.map((word) => `\n  - ${word}`).join('') : ' []'}
  m_CustomRenderQueue: ${queue}
  stringTagMap:${Object.keys(tags).length ? Object.entries(tags).map(([key, value]) => `\n    ${key}: ${value}`).join('') : ' {}'}
  disabledShaderPasses: []
  m_SavedProperties:
    serializedVersion: 3
    m_TexEnvs:
${Object.entries(textures).map(([name, id]) => `    - ${name}:\n        m_Texture: {fileID: 2800000, guid: ${id}, type: 3}\n        m_Scale: {x: 1, y: 1}\n        m_Offset: {x: 0, y: 0}\n`).join('')}    m_Ints: []
    m_Floats:
${Object.entries(floats).map(([name, value]) => `    - ${name}: ${value}\n`).join('')}    m_Colors:
${Object.entries(colors).map(([name, [r, g, b, a = 1]]) => `    - ${name}: {r: ${r}, g: ${g}, b: ${b}, a: ${a}}\n`).join('')}`;

describe('a shader that is not there', () => {
  it("keeps the picture, tint, outline, glow and bumps in lilToon's own words", () => {
    const { settings, effects } = matchMaterial(material({
      textures: { _MainTex: picture('a'), _BumpMap: picture('b'), _EmissionMap: picture('c') },
      floats: { _outline_width: 0.2, _OutlineMode: 1, _Culling: 0 },
      colors: { _Color: [1, 0.5, 0, 0], _outline_color: [0.2, 0.1, 0], _EmissionColor: [2, 0, 0] },
    }));
    expect(settings.guid).toBe(OUTLINE);
    expect(effects).toEqual(['surface detail', 'glow', 'outline']);
    expect(settings.floats).toMatchObject({ _OutlineWidth: 0.2, _UseBumpMap: 1, _UseEmission: 1, _Cull: 0 });
    expect(settings.colors).toMatchObject({ _Color: [1, 0.5, 0, 1], _OutlineColor: [0.2, 0.1, 0, 1], _EmissionColor: [2, 0, 0, 1] });
    expect(settings.textures._MainTex.guid).toBe(picture('a'));
  });

  it('does not switch on what an earlier shader left behind', () => {
    const { settings, effects, shine } = matchMaterial(material({
      textures: { _MainTex: picture('a'), _MatCap: picture('d') },
      floats: { _Metallic: 1, _outline_width: 0.2, _OutlineMode: 0, _MatcapType: 0, _RimIntensity: 0, _EnableEmission: 0 },
      colors: { _EmissionColor: [1, 1, 1], _RimColor: [1, 1, 1] },
    }));
    expect(effects).toEqual([]);
    expect(settings.guid).toBe(LILTOON);
    // A black suit turned white with a guess at its metal, so that is only told.
    expect(settings.floats._UseReflection).toBeUndefined();
    expect(shine).toBe(true);
  });

  it('does not make a white glow without a picture light up a whole part', () => {
    expect(matchMaterial(material({ colors: { _EmissionColor: [1, 1, 1] }, keywords: ['_EMISSION'] })).effects).toEqual([]);
  });

  it('cuts out or sees through only when the material says so', () => {
    const shader = (options) => matchMaterial(material(options)).settings.guid;
    expect(shader({ tags: { RenderType: 'TransparentCutout' } })).toBe(CUTOUT);
    expect(shader({ queue: 3000 })).toBe(CUTOUT);
    expect(shader({ tags: { RenderType: 'Transparent' } })).toBe(TRANSPARENT);
  });

  it('is nothing for a file that is no material', () => {
    expect(matchMaterial('%YAML 1.1\nGameObject:\n')).toBeNull();
  });
});

it('reads a material as it was written', () => {
  const settings = parseMaterial(material({ textures: { _Matcap: picture('d') }, floats: { _RimIntensity: 0.143 }, colors: { _Color: [1, 0.5, 0, 0.25] }, keywords: ['USE_MATCAP'], queue: 2450 }));
  expect(settings).toMatchObject({ guid: picture('9'), keywords: ['USE_MATCAP'], floats: { _RimIntensity: 0.143 }, colors: { _Color: [1, 0.5, 0, 0.25] }, queue: 2450 });
  expect(settings.textures._Matcap).toEqual({ guid: picture('d'), scale: [1, 1], offset: [0, 0] });
});
