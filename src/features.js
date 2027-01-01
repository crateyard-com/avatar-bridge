// Settings of the VRCFury components saved on an avatar, read from the saved data alone.
// A feature is reported only when every part of it that changes the result was understood.
// Everything else is listed in `unsupported`, so nothing is silently copied halfway.

const componentGuid = 'd9e94e501a2d4c95bff3d5601013d923';
const SIGNS = ['neutral', 'fist', 'open', 'point', 'peace', 'rock', 'gun', 'thumbsup'];
const HANDS = ['either', 'left', 'right', 'combo'];
// VRChat's playable layer numbers, as the avatar descriptor saves them.
const LAYERS = { 0: 'Base', 2: 'Additive', 3: 'Gesture', 4: 'Action', 5: 'FX', 6: 'Sitting', 7: 'TPose', 8: 'IKPose' };
// Unity's HumanBodyBones, in order.
export const BONES = ('Hips LeftUpperLeg RightUpperLeg LeftLowerLeg RightLowerLeg LeftFoot RightFoot Spine Chest Neck Head ' +
  'LeftShoulder RightShoulder LeftUpperArm RightUpperArm LeftLowerArm RightLowerArm LeftHand RightHand LeftToes RightToes LeftEye RightEye Jaw ' +
  ['Left', 'Right'].flatMap(side => ['Thumb', 'Index', 'Middle', 'Ring', 'Little']
    .flatMap(finger => ['Proximal', 'Intermediate', 'Distal'].map(joint => side + finger + joint))).join(' ') +
  ' UpperChest').split(' ');
// The main object of an asset file has a fixed ID, used when only the GUID was saved.
const MAIN_ID = { clip: '7400000', material: '2100000', controller: '9100000', data: '11400000', texture: '2800000' };
const EXTENSIONS = { clip: 'anim', material: 'mat', controller: 'controller', data: 'asset' };

const list = value => Array.isArray(value) ? value : [];
const filled = value => Array.isArray(value) ? value.length > 0 : !!value && value !== '0';
const text = value => (typeof value === 'string' && value.length <= 500 && !/[\x00-\x1f]/.test(value)) || Number.isFinite(value) ? String(value) : '';
const number = (value, otherwise = 0) => Number.isFinite(value) ? value : otherwise;
const kebab = name => name.replace(/([a-z\d])([A-Z])/g, '$1-$2').toLowerCase();
const tags = (on, value) => on ? text(value).split(',').map(tag => tag.trim()).filter(Boolean) : [];

class Unsupported extends Error {}
const stop = code => { throw new Unsupported(code); };

// Saved references are `references.RefIds` entries, or numbered keys in older saves.
function references(data) {
  const saved = data.references, found = new Map();
  if (saved?.RefIds) for (const item of list(saved.RefIds)) found.set(String(item?.rid), item);
  else for (const [key, item] of Object.entries(saved ?? {})) if (item?.type) found.set(String(Number(key)), item);
  return found;
}

const pointer = entry => String(entry?.rid ?? entry?.id);

export function readFeatures({ components, target, warn, paths, byPath, replacements }) {
  const result = { version: 1, toggles: [], gestures: [], links: [], controllers: [], unsupported: [] };
  let budget = 4096;

  for (const doc of components) {
    const { data } = doc;
    const found = references(data);
    if (data.m_Script?.guid !== componentGuid && ![...found.values()].some(item => item?.type?.asm === 'VRCFury')) continue;
    const owner = target(doc, data.m_GameObject);
    const report = (code, feature, name) => result.unsupported.push({ code, feature, owner, ...name ? { name } : {} });
    if (filled(data.somethingIsBroken)) report('broken-save', 'Component');

    const need = ref => target(doc, ref) || stop('missing-target');
    const replace = new Map();
    // An asset is saved as a plain reference, or wrapped with its GUID and path.
    const asset = (saved, kind) => {
      const ref = saved?.objRef?.fileID && saved.objRef.fileID !== '0' ? saved.objRef : saved;
      const direct = filled(ref?.fileID);
      const [id, path] = typeof saved?.id === 'string' ? saved.id.split('|', 2) : [];
      const guid = direct ? ref.guid || doc.guid : /^[a-f\d]{32}$/.test(id) && id;
      if (paths && path && !paths.has(guid)) {
        const key = path.replaceAll('\\', '/').toLowerCase();
        const match = byPath.get(key);
        const fileID = direct ? ref.fileID : MAIN_ID[kind];
        // Sub-asset IDs are local to their original file; a path only proves the main asset.
        if (match && fileID === MAIN_ID[kind]) {
          const supported = kind === 'texture' ? /\.(png|jpe?g|tga)$/.test(key) : key.endsWith(`.${EXTENSIONS[kind]}`);
          if (supported) return { guid: match, fileID };
        }
        if (kind === 'controller' && guid && !byPath.has(key) && key.endsWith('.controller')) {
          if (/(?:^|\/)vrlabs\/(?:avatars\/)?marker(?:\/|[ ._-])/.test(key)) replace.set(guid, 'marker');
          if (/(?:^|\/)go[ _-]?go[ _-]?loco(?:\/|[ ._-])/.test(key)) replace.set(guid, 'locomotion');
        }
      }
      return guid ? { guid, fileID: direct ? ref.fileID : MAIN_ID[kind] } : null;
    };

    function action(entry) {
      const item = found.get(pointer(entry));
      const kind = item?.type?.class;
      if (!kind) stop('unreadable-action');
      const saved = item.data ?? {};
      const desktop = filled(saved.desktopActive), android = filled(saved.androidActive);
      const local = filled(saved.localOnly), remote = filled(saved.remoteOnly);
      if (local && remote) stop('option-local-or-remote-only');
      const change = readAction(kind, saved);
      if (desktop !== android) change.platform = desktop ? 'pc' : 'quest';
      if (local || remote) change.audience = local ? 'local' : 'remote';
      return change;
    }

    function readAction(kind, saved) {
      switch (kind) {
        case 'ObjectToggleAction':
          // Saves without a mode predate it, and flip the object's own state.
          return { type: 'active', target: need(saved.obj), state: ['on', 'off', 'flip'][saved.mode ?? 2] ?? stop('unreadable-action') };
        case 'BlendShapeAction': {
          const shape = text(saved.blendShape) || stop('unreadable-action');
          const all = saved.allRenderers === undefined ? !filled(saved.renderer?.fileID) : filled(saved.allRenderers);
          return { type: 'blendShape', renderer: all ? null : need(saved.renderer), shape, value: number(saved.blendShapeValue, 100) };
        }
        case 'ScaleAction':
          return { type: 'scale', target: need(saved.obj), scale: Number.isFinite(saved.scale) ? saved.scale : stop('unreadable-action') };
        case 'AnimationClipAction':
          return { type: 'clip', clip: asset(saved.clip, 'clip') ?? stop('missing-asset') };
        case 'MaterialPropertyAction': {
          const property = text(saved.propertyName);
          // Types 1 to 3 are colours and vectors, which are not one number. Older saves have no type.
          if (!/^_[a-zA-Z0-9_]{1,127}$/.test(property) || !Number.isFinite(saved.value) || [1, 2, 3].includes(saved.propertyType)) stop('action-material-property');
          // Older saves point at the Renderer in `renderer`, newer ones at its object in `renderer2`.
          const renderer = filled(saved.renderer2?.fileID) ? saved.renderer2 : saved.renderer;
          return { type: 'materialFloat', renderer: filled(saved.affectAllMeshes) ? null : need(renderer), property, value: saved.value };
        }
        case 'MaterialAction': {
          const renderer = filled(saved.renderer?.fileID) ? saved.renderer : saved.obj;
          const slot = Number.isInteger(saved.materialIndex) && saved.materialIndex >= 0 ? saved.materialIndex : stop('unreadable-action');
          return { type: 'material', renderer: need(renderer), slot, material: asset(saved.mat, 'material') ?? stop('missing-asset') };
        }
        default:
          return stop(`action-${kebab(kind.replace(/Action$/, ''))}`);
      }
    }
    const actions = state => list(state?.actions).map(entry => {
      if (--budget < 0) stop('reader-limit');
      return action(entry);
    });
    const anyActions = (...states) => states.some(state => list(state?.actions).length);

    function toggle(saved) {
      if (filled(saved.securityEnabled)) stop('option-security');
      if (filled(saved.hasTransition) && anyActions(saved.transitionStateIn, saved.transitionStateOut,
        saved.localTransitionStateIn, saved.localTransitionStateOut)) stop('option-transition');
      if (filled(saved.hasExitTime)) stop('option-run-to-completion');
      if (filled(saved.enableDriveGlobalParam)) stop('option-drive-global-parameter');
      if (filled(saved.resetPhysbones)) stop('option-reset-physbones');
      const slider = filled(saved.slider), on = filled(saved.defaultOn);
      // Saves before version 3 only used the starting position together with Default On.
      const start = number(saved.defaultSliderValue, on ? 1 : 0);
      const read = {
        path: text(saved.name).split('/').filter(Boolean), owner, default: on, saved: filled(saved.saved), hold: filled(saved.holdButton),
        slider, sliderDefault: slider && (on || saved.version >= 3) ? Math.min(1, Math.max(0, start)) : 0,
        exclusive: tags(filled(saved.enableExclusiveTag), saved.exclusiveTag), exclusiveOffState: filled(saved.exclusiveOffState),
        parameter: filled(saved.useGlobalParam) && text(saved.globalParam) || null, actions: actions(saved.state),
      };
      if (filled(saved.separateLocal)) {
        const local = actions(saved.localState);
        if ([...local, ...read.actions].some(change => change.audience)) stop('option-separate-local');
        for (const change of read.actions) change.audience = 'remote';
        for (const change of local) change.audience = 'local';
        read.actions.push(...local);
      }
      if (filled(saved.enableIcon)) {
        const icon = asset(saved.icon, 'texture');
        if (icon) read.icon = icon;
        else if (saved.icon?.id) report('option-icon', 'Toggle', text(saved.name));
      }
      if (filled(saved.sliderInactiveAtZero) && slider) report('option-slider-passthrough', 'Toggle', text(saved.name));
      result.toggles.push(read);
    }

    // Each hand sign row stands alone, so one unreadable row does not lose the others.
    function gestures(saved) {
      for (const row of list(saved.gestures)) {
        const hand = HANDS[row?.hand], sign = SIGNS[row?.sign], combo = hand === 'combo';
        const sign2 = combo ? SIGNS[row?.comboSign] : null;
        const name = [hand, sign, sign2].filter(Boolean).join(' ');
        try {
          if (!hand || !sign || (combo && !sign2)) stop('unreadable-feature');
          if (filled(row.enableLockMenuItem)) stop('option-gesture-lock');
          result.gestures.push({
            owner, hand, sign, sign2, weight: filled(row.enableWeight) && (sign === 'fist' || sign2 === 'fist'),
            exclusive: tags(filled(row.enableExclusiveTag), row.exclusiveTag),
            ...(filled(row.disableBlinking) && { disableBlinking: true }),
            transition: filled(row.customTransitionTime) ? number(row.transitionTime, 0.1) : 0.1,
            actions: actions(row.state),
          });
        } catch (error) {
          if (!(error instanceof Unsupported)) throw error;
          report(error.message, 'GestureDriver', name);
        }
      }
    }

    function armature(saved) {
      if (text(saved.forceMergedName)) stop('option-forced-name');
      const to = saved.linkTo ? list(saved.linkTo) : [{
        useBone: saved.bonePathOnAvatar ? 0 : 1, bone: saved.boneOnAvatar, offset: saved.bonePathOnAvatar,
      }];
      const targets = [];
      for (const entry of to) {
        const useObj = filled(entry?.useObj), useBone = !useObj && filled(entry?.useBone);
        const link = { bone: useBone ? BONES[entry.bone] ?? '' : '', to: useObj ? target(doc, entry.obj) : '', path: text(entry?.offset) };
        if (link.bone || link.to || (!useObj && !useBone && link.path)) targets.push(link);
      }
      if (!targets.length) stop('missing-target');
      if (text(saved.fallbackBones)) report('option-fallback-bones', 'ArmatureLink');
      // Older saves did not say how to merge or align; the plugin chose while building.
      const explicit = saved.version >= 7;
      result.links.push({
        type: 'armature', owner, prop: need(saved.propBone), targets,
        recursive: explicit ? filled(saved.recursive) : null,
        align: explicit ? { position: filled(saved.alignPosition), rotation: filled(saved.alignRotation), scale: filled(saved.alignScale) } : null,
        keepOffsets: explicit ? null : ['auto', 'yes', 'no'][saved.keepBoneOffsets2] ?? null,
        removeSuffix: text(saved.removeBoneSuffix), forceOneWorldScale: filled(saved.forceOneWorldScale),
        removeParentConstraints: saved.removeParentConstraints === undefined || filled(saved.removeParentConstraints),
      });
    }

    function blendshapes(saved) {
      if (filled(saved.includes) || filled(saved.excludes)) stop('option-shape-mapping');
      const skins = list(saved.linkSkins).length ? list(saved.linkSkins).map(skin => skin?.renderer) : list(saved.objs);
      if (!skins.length) stop('missing-target');
      result.links.push({
        type: 'blendshape', owner, base: text(saved.baseObj) || stop('missing-target'), renderers: skins.map(need),
        includeAll: saved.includeAll === undefined || filled(saved.includeAll), exactMatch: filled(saved.exactMatch),
      });
    }

    function controller(saved) {
      for (const [key, code] of [
        ['smoothedPrms', 'option-smoothed-parameters'], ['faceTrackingMeshes', 'option-face-tracking'],
        ['faceTrackingBlendshapeSets', 'option-face-tracking'], ['faceTrackingParameterBehaviors', 'option-face-tracking'],
        ['visemeDampenMode', 'option-viseme-dampening'], ['disableAvatarDescriptorEyeBoneRotation', 'option-eye-rotation'],
        ['injectParams', 'option-injected-parameters'], ['removePrefixes', 'option-path-prefix'], ['addPrefix', 'option-path-prefix'],
        ['useSecurityForToggle', 'option-security'],
      ]) if (filled(saved[key])) stop(code);
      // Older saves hold one controller, menu and parameter file in fields of their own.
      const entries = (many, field, old, kind, extra) => {
        const items = list(many).length ? many : asset(old, kind) ? [{ [field]: old, ...extra }] : [];
        return items.flatMap(item => {
          const ref = asset(item?.[field], kind);
          if (ref) return [{ item, ref }];
          if (!filled(saved.allowMissingAssets)) stop('missing-asset');
          return [];
        });
      };
      const requested = entries(saved.controllers, 'controller', saved.controller, 'controller', { type: 5 });
      const controllers = [];
      for (const { item, ref } of requested) {
        const replacement = replace.get(ref.guid);
        if (replacement) replacements.add(replacement);
        else controllers.push({ ref, layer: LAYERS[item.type] ?? stop('unreadable-feature') });
      }
      // The replacement brings its own controls. Installing the orphaned
      // parameters would reserve their names and suppress the replacement.
      if (requested.length && !controllers.length) return;
      result.controllers.push({
        owner,
        root: filled(saved.rootObjOverride?.fileID) ? need(saved.rootObjOverride) : owner,
        controllers,
        // Saved as on by default, and only means something for a locomotion layer.
        overwriteLocomotion: filled(saved.overwriteLocomotion) && controllers.some(({ layer }) => layer === 'Base'),
        menus: entries(saved.menus, 'menu', saved.menu, 'data', { prefix: saved.submenu })
          .map(({ item, ref }) => ({ ref, prefix: text(item.prefix) })),
        parameters: entries(saved.prms, 'parameters', saved.parameters, 'data').map(({ ref }) => ({ ref })),
        globalParameters: list(saved.globalParams).map(text).filter(Boolean),
        bindingRewrites: list(saved.rewriteBindings).map(edit => ({ from: text(edit?.from), to: text(edit?.to), delete: filled(edit?.delete) })),
        rootBindingsApplyToAvatar: filled(saved.rootBindingsApplyToAvatar),
        allNonsyncedAreGlobal: filled(saved.allNonsyncedAreGlobal),
        ignoreSaved: filled(saved.ignoreSaved),
        toggleParameter: text(saved.toggleParam) || null,
      });
    }

    function firstPerson() {
      if (!owner) stop('missing-target');
      const visible = result.headVisible ??= [];
      if (!visible.includes(owner)) visible.push(owner);
    }
    const readers = { Toggle: toggle, GestureDriver: gestures, ArmatureLink: armature, BlendShapeLink: blendshapes, FullController: controller, ShowInFirstPerson: firstPerson };
    const features = [...data.content ? [data.content] : [], ...list(data.config?.features)]
      .filter(entry => !['-2', 'undefined'].includes(pointer(entry)));
    if (!features.length) report('unreadable-feature', 'Component');
    for (const entry of features) {
      if (--budget < 0) { warn('reader-limit'); return result; }
      const item = found.get(pointer(entry)), kind = text(item?.type?.class);
      if (!kind) report('unreadable-feature', 'Component');
      else if (!Object.hasOwn(readers, kind)) report(`feature-${kebab(kind)}`, kind);
      else try {
        readers[kind](item.data ?? {});
      } catch (error) {
        if (!(error instanceof Unsupported)) throw error;
        report(error.message, kind, kind === 'Toggle' ? text(item.data?.name) : '');
      }
    }
  }
  return result;
}
