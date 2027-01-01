/**
 * Reads materials, and describes a stand-in for a shader that is not there: lilToon with the effects that the material's saved
 * settings describe. Shaders share many names for the same thing. A material also keeps the settings of shaders it had before, so
 * an effect only counts with proof that it is in use: a picture of its own, a switch that is on, or a colour that is not the one
 * Unity fills in.
 *
 * AudioLink is rebuilt only for materials saved in lilToon's own words, such as those of shaders made from lilToon. Other shaders
 * name and read these settings in their own ways, so their glow stays an ordinary one.
 */

const NUMBER = '(-?(?:\\d+(?:\\.\\d*)?|\\.\\d+)(?:[eE][+-]?\\d+)?)';
const SCALAR = new RegExp(`^ {4}- ([^:\\n]+): ${NUMBER}$`, 'gm');
const COLOUR = new RegExp(`^ {4}- ([^:\\n]+): \\{r: ${NUMBER},\\s+g: ${NUMBER},\\s+b: ${NUMBER},\\s+a: ${NUMBER}\\}`, 'gm');
const TEXTURE = new RegExp(`^ {4}- ([^:\\n]+):\\s+m_Texture:\\s+\\{fileID:\\s+-?\\d+(?:,\\s+guid:\\s+([a-f0-9]{32}),\\s+type:\\s+\\d+)?\\}\\s+m_Scale:\\s+\\{x: ${NUMBER},\\s+y: ${NUMBER}\\}\\s+m_Offset:\\s+\\{x: ${NUMBER},\\s+y: ${NUMBER}\\}`, 'gm');

// The lines of one list in a .mat file, such as m_Floats.
function section(text, key) {
  return text.match(new RegExp(`^ {4}${key}:[^\\n]*((?:\\n(?: {4}- | {6})[^\\n]*)*)`, 'm'))?.[1] ?? '';
}

function stringTags(text) {
  const block = text.match(/^ {2}stringTagMap:((?:\n {4}[^\n]*)*)/m)?.[1] ?? '';
  return Object.fromEntries([...block.matchAll(/^ {4}([\w ]+): (.*)$/gm)].map(([, key, value]) => [key, value.trim().replace(/^(['"])(.*)\1$/, '$2')]));
}

function list(text, key) {
  return [...(text.match(new RegExp(`^ {2}${key}:((?:\\n {2}- [^\\n]*)*)`, 'm'))?.[1] ?? '').matchAll(/- (\S+)/g)].map(([, word]) => word);
}

/** Everything a .mat file holds, whatever its shader is, or null when it is not a material. */
export function parseMaterial(matText) {
  const text = String(matText).replaceAll('\r\n', '\n');
  if (!/^Material:/m.test(text)) return null;
  const tags = stringTags(text);
  const scalars = (key) => Object.fromEntries([...section(text, key).matchAll(SCALAR)].map(([, name, value]) => [name, Number(value)]));
  return {
    tags,
    guid: text.match(/^ {2}m_Shader: \{fileID:\s+-?\d+,\s+guid:\s+([a-f0-9]{32})/m)?.[1],
    floats: scalars('m_Floats'),
    ints: scalars('m_Ints'),
    colors: Object.fromEntries([...section(text, 'm_Colors').matchAll(COLOUR)].map(([, name, ...parts]) => [name, parts.map(Number)])),
    textures: Object.fromEntries([...section(text, 'm_TexEnvs').matchAll(TEXTURE)].map(([, name, ref, ...place]) => {
      const [sx, sy, ox, oy] = place.map(Number);
      return [name, { guid: ref, scale: [sx, sy], offset: [ox, oy] }];
    })),
    keywords: [...list(text, 'm_ValidKeywords'), ...list(text, 'm_InvalidKeywords'), ...(text.match(/^ {2}m_ShaderKeywords:((?:[^\n]*)(?:\n {4}[^\n]*)*)/m)?.[1].split(/\s+/) ?? [])],
    disabledPasses: list(text, 'disabledShaderPasses'),
    queue: Number(text.match(/^ {2}m_CustomRenderQueue: (-?\d+)$/m)?.[1] ?? -1),
    renderType: tags.RenderType,
  };
}

const LIL = {
  solid: 'df12117ecd77c31469c224178886498e', solidOutline: 'efa77a80ca0344749b4f19fdd5891cbe',
  cutout: '85d6126cae43b6847aff4b13f4adb8ec', cutoutOutline: '3b4aa19949601f046a20ca8bdaee929f',
  clear: '165365ab7100a044ca85fc8c33548a62', clearOutline: '3c79b10c7e0b2784aaa4c2f8dd17d55e',
};
/** The one that cuts holes, for a solid one. Whether a picture has holes is only known once the avatar is read. */
export const CUTOUT_OF = { [LIL.solid]: LIL.cutout, [LIL.solidOutline]: LIL.cutoutOutline };
const MOST_OUTLINE = 0.5;
/** lilToon's glows. The second one has the same settings with this ending. */
const GLOWS = ['', '2nd'];
// What reacts to sound apart from the glow, such as moving the surface or showing other pictures, stays off.
const SOUND = /^_(UseAudioLink$|AudioLink(?!2|Vertex)|AudioLink2Emission)/;
// lilToon's strength, blink strength, blink speed and blink threshold in a world without AudioLink: a steady, ordinary glow.
const STEADY = [1, 0, 2, 0.75];

const clamp = (value, low = 0, high = 1) => Math.min(high, Math.max(low, value));
const isBlack = (color) => !color || color.slice(0, 3).every((part) => part <= 0.001);

/**
 * @param {string} matText a Unity .mat file whose shader is not there
 * @returns {{ settings: object, effects: string[], shine: boolean } | null} settings as parseMaterial gives them, for the lilToon
 *   shader with that guid, or null when it is not a material. shine says that it may have had metal
 *   shine, which is left out: every shader reads those pictures in its own way, and old settings of it stay behind. A wrong guess
 *   turns a black suit white.
 */
export function matchMaterial(matText) {
  const material = parseMaterial(matText);
  if (!material) return null;
  const { floats: saved, ints, colors: savedColors, textures: savedTextures, keywords, queue, renderType } = material;
  const words = new Set(keywords), effects = [];
  const number = (...names) => {
    for (const name of names) if (Number.isFinite(saved[name] ?? ints[name])) return saved[name] ?? ints[name];
    return undefined;
  };
  const picture = (...names) => names.map((name) => savedTextures[name]).find((found) => found?.guid) ?? null;
  const color = (...names) => names.map((name) => savedColors[name]).find(Boolean) ?? null;

  const floats = {}, colors = {}, textures = {};
  const use = (effect, add) => {
    effects.push(effect);
    add();
  };
  const main = picture('_MainTex', '_BaseMap', '_BaseColorMap');
  if (main) textures._MainTex = main;
  // An alpha of 0 is normal on a solid material, and would make a cut-out one disappear.
  colors._Color = [...(color('_Color', '_BaseColor') ?? [1, 1, 1]).slice(0, 3), 1];

  // Shade in the colours of the material where it has them, and otherwise lilToon's own soft shade.
  floats._UseShadow = 1;
  const shade = color('_1st_ShadeColor', '_ShadeColor');
  if (shade && !isBlack(shade)) use('shade', () => {
    colors._ShadowColor = [...shade.slice(0, 3), 1];
    const drawn = picture('_1st_ShadeMap', '_ShadeTexture', '_ShadeMap');
    if (drawn) textures._ShadowColorTex = drawn;
    const border = number('_BaseColor_Step');
    if (border !== undefined) floats._ShadowBorder = clamp(border);
    const blur = number('_BaseShade_Feather');
    if (blur !== undefined) floats._ShadowBlur = clamp(blur);
  });

  const bumps = picture('_NormalMap', '_BumpMap'), height = number('_BumpScale', '_NormalMapScale') ?? 1;
  if (bumps && height !== 0 && number('_UseBumpMap') !== 0) use('surface detail', () => {
    Object.assign(floats, { _UseBumpMap: 1, _BumpScale: clamp(height, -10, 10) });
    textures._BumpMap = bumps;
  });

  // Unity gives every material a black glow, and some shaders a white one. White lights up everything without a picture that says where.
  const glow = color('_EmissionColor', '_Emissive_Color'), glows = picture('_EmissionMap', '_Emissive_Tex'), strength = number('_EmissionStrength') ?? 1;
  const isOn = number('_EnableEmission') !== 0 && number('_UseEmission') !== 0 && strength > 0;
  // Only switches that are on count, so all of them have to be: AudioLink, the glow, and the glow following the sound.
  const shown = GLOWS.filter(end => number(`_UseEmission${end}`) === 1 && !isBlack(color(`_Emission${end}Color`)));
  const heard = number('_UseAudioLink') === 1 && shown.some(end => number(`_AudioLink2Emission${end}`) === 1);
  // Derivatives can use the same layer settings even when the shader GUID changed.
  // Keep UV transforms, masks and animation settings only for enabled layers.
  const keepLayers = [];
  if (shown.length) use(heard ? 'AudioLink glow' : 'glow', () => {
    for (const end of shown) keepLayers.push(end ? /^_(UseEmission2nd$|Emission2nd)/ : /^_(UseEmission$|Emission(?!2nd))/);
    if (heard) keepLayers.push(SOUND);
  });
  else if (glow && !isBlack(glow) && isOn && (glows || (words.has('_EMISSION') && glow.slice(0, 3).some((part) => part < 0.99)))) use('glow', () => {
    floats._UseEmission = 1;
    colors._EmissionColor = [...glow.slice(0, 3).map((part) => part * Math.min(strength, 10)), 1];
    if (glows) textures._EmissionMap = glows;
  });

  for (const suffix of ['2nd', '3rd']) {
    if (number(`_UseMain${suffix}Tex`) !== 1 || !picture(`_Main${suffix}Tex`)) continue;
    use(`${suffix} texture`, () => keepLayers.push(new RegExp(`^_(UseMain${suffix}Tex$|Main${suffix}|Color${suffix}$)`)));
  }
  if (keepLayers.length) {
    const keep = (from, to) => {
      for (const name in from) {
        if (to === textures && !from[name].guid) continue;
        if (keepLayers.some(pattern => pattern.test(name))) to[name] = from[name];
      }
    };
    keep(saved, floats);
    keep(ints, floats);
    keep(savedColors, colors);
    keep(savedTextures, textures);
    if (heard) colors._AudioLinkDefaultValue ??= STEADY;
  }
  const cap = picture('_MatCap', '_Matcap', '_MatCap_Sampler', '_SphereAdd', '_MatCapTex');
  // 0 switches it off in the shaders that have these.
  if (cap && number('_MatcapType', '_MatCap_On', '_UseMatCap', '_MatcapEnable') !== 0) use('reflections', () => {
    // Added as light at part strength, because some of these multiply and a dark picture would do nothing here.
    Object.assign(floats, { _UseMatCap: 1, _MatCapBlendMode: 1, _MatCapBlend: clamp(number('_MatcapStrength', '_MatcapIntensity') ?? 0.5) });
    textures._MatCapTex = cap;
    const mask = picture('_MatcapMask', '_Set_MatcapMask');
    if (mask) textures._MatCapBlendMask = mask;
  });

  const edge = color('_RimLightColor', '_RimColor'), edgeStrength = number('_RimIntensity', '_RimLight');
  if (edge && !isBlack(edge) && edgeStrength > 0) use('light at the edges', () => {
    floats._UseRim = 1;
    colors._RimColor = [...edge.slice(0, 3).map((part) => part * Math.min(edgeStrength, 2)), 1];
  });

  const line = outline(number, color);
  if (line) use('outline', () => {
    floats._OutlineWidth = line.width;
    colors._OutlineColor = [...line.color.slice(0, 3), 1];
  });

  let kind = 'solid';
  if (/^Transparent$/.test(renderType ?? '')) kind = 'clear';
  // A late queue alone does not say it is see-through. Cutting leaves a picture without holes as it is.
  else if (/Cutout/i.test(renderType ?? '') || queue >= 2450) kind = 'cutout';
  if (kind === 'clear') {
    Object.assign(floats, { _SrcBlend: 5, _DstBlend: 10 });
    colors._Color[3] = color('_Color', '_BaseColor')?.[3] ?? 1;
  }
  const cut = number('_Cutoff');
  floats._Cutoff = cut > 0 && cut < 1 ? cut : 0.5;
  const sides = number('_Culling', '_CullingMode', '_CullMode', '_Cull');
  floats._Cull = [0, 1, 2].includes(sides) ? sides : 2;

  const settings = { guid: LIL[line ? `${kind}Outline` : kind], floats, ints: {}, colors, textures, keywords: [], disabledPasses: [], queue, renderType };
  const shine = Boolean(picture('_MetallicGlossMap', '_MetallicMap', '_MetallicMask')) || number('_Metallic') >= 0.3;
  return { settings, effects, shine };
}

// Each shader measures the line in its own way. lilToon counts in centimetres.
function outline(number, color) {
  const cubed = number('_outline_width'), chan = number('_Outline_Width'), plain = number('_OutlineWidth');
  if (cubed > 0 && number('_OutlineMode') > 0) return { width: clamp(cubed, 0, MOST_OUTLINE), color: color('_outline_color') ?? [0, 0, 0] };
  if (chan > 0 && number('_OUTLINE') !== undefined) return { width: clamp(chan / 10, 0, MOST_OUTLINE), color: color('_Outline_Color') ?? [0, 0, 0] };
  if (plain > 0 && number('_OutlineWidthMode', '_EnableOutlines', '_EnableOutline') > 0) return { width: clamp(plain, 0, MOST_OUTLINE), color: color('_OutlineColor', '_LineColor') ?? [0, 0, 0] };
  return null;
}
