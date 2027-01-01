import { describe, expect, it } from 'bun:test';
import { matchMaterial, parseMaterial } from 'avatar-bridge';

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

  it("keeps a glow that follows AudioLink as lilToon saved it, without what else reacted to the sound", () => {
    const { settings, effects } = matchMaterial(material({
      textures: { _EmissionMap: picture('c'), _AudioLinkMask: picture('e') },
      floats: { _UseAudioLink: 1, _UseEmission: 1, _AudioLink2Emission: 1, _AudioLink2Vertex: 1, _AudioLinkVertexUVMode: 1, _AudioLinkUVMode: 3, _UseEmission2nd: 0 },
      colors: { _EmissionColor: [1, 1, 1], _Emission2ndColor: [1, 0, 0], _AudioLinkUVParams: [0.5, 0, 0, 0.375], _AudioLinkDefaultValue: [0, 0, 2, 0.75] },
    }));
    expect(effects).toEqual(['AudioLink glow']);
    expect(settings.floats).toMatchObject({ _UseAudioLink: 1, _UseEmission: 1, _AudioLink2Emission: 1, _AudioLinkUVMode: 3 });
    expect(settings.colors).toMatchObject({ _EmissionColor: [1, 1, 1, 1], _AudioLinkUVParams: [0.5, 0, 0, 0.375], _AudioLinkDefaultValue: [0, 0, 2, 0.75] });
    expect(settings.textures._AudioLinkMask.guid).toBe(picture('e'));
    for (const name of ['_AudioLink2Vertex', '_AudioLinkVertexUVMode', '_UseEmission2nd']) expect(settings.floats[name]).toBeUndefined();
    expect(settings.colors._Emission2ndColor).toBeUndefined();
  });

  it('glows steadily without AudioLink when the material does not say otherwise', () => {
    const { settings } = matchMaterial(material({
      floats: { _UseAudioLink: 1, _UseEmission2nd: 1, _AudioLink2Emission2nd: 1 },
      colors: { _Emission2ndColor: [0, 1, 0] },
    }));
    expect(settings.floats).toMatchObject({ _UseEmission2nd: 1, _AudioLink2Emission2nd: 1 });
    expect(settings.colors._AudioLinkDefaultValue).toEqual([1, 0, 2, 0.75]);
  });

  it('keeps an ordinary glow when AudioLink is not switched on for it', () => {
    const { settings, effects } = matchMaterial(material({
      textures: { _EmissionMap: picture('c') },
      floats: { _UseAudioLink: 0, _UseEmission: 1, _AudioLink2Emission: 1 },
      colors: { _EmissionColor: [0, 0, 1] },
    }));
    expect(effects).toEqual(['glow']);
    expect(settings.floats._UseAudioLink).toBeUndefined();
    expect(settings.colors._EmissionColor).toEqual([0, 0, 1, 1]);
  });

  it('keeps enabled decal placement, tint, mask and the independent second glow without reactivating old layers', () => {
    const text = material({
      textures: { _Main2ndTex: picture('a'), _Main2ndBlendMask: picture('b'), _Main3rdTex: picture('c'),
        _Emission2ndMap: picture('d'), _EmissionMap: picture('e'), _BumpMap: picture('f') },
      floats: { _UseMain2ndTex: 1, _Main2ndTexIsDecal: 1, _Main2ndTexAngle: 0.4, _UseMain3rdTex: 0,
        _UseEmission: 0, _UseEmission2nd: 1, _Emission2ndBlend: 0.6, _UseBumpMap: 0 },
      colors: { _Color2nd: [0.5, 1, 0, 0.8], _EmissionColor: [4, 0, 0], _Emission2ndColor: [0, 1, 2] },
    }).replace('m_Offset: {x: 0, y: 0}', 'm_Offset: {x: 0.2, y: -0.3}');
    const { settings } = matchMaterial(text);
    expect(settings.floats).toMatchObject({ _Main2ndTexIsDecal: 1, _Main2ndTexAngle: 0.4, _Emission2ndBlend: 0.6 });
    expect(settings.colors).toMatchObject({ _Color2nd: [0.5, 1, 0, 0.8], _Emission2ndColor: [0, 1, 2, 1] });
    expect(settings.textures._Main2ndTex.offset).toEqual([0.2, -0.3]);
    expect(Object.keys(settings.textures).sort()).toEqual(['_Emission2ndMap', '_Main2ndBlendMask', '_Main2ndTex']);
    expect(settings.colors._EmissionColor).toBeUndefined();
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
