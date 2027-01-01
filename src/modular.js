// Settings of the Modular Avatar components saved on an avatar, read from the saved data and the public manual.
// They are given in the same shape as those of features.js, so an importer builds both the same way.

import { solveReactions } from './reactions.js';
import { chainOf, readTree } from './tree.js';

const SCRIPTS = new Map(Object.entries({
  '6fd7cab7d93b403280f2f9da978d8a4f': 'BlendshapeSync', '42581d8044b64899834d3d515ab3a144': 'BoneProxy', 'e362b3df8a3d478c82bf5ffe18f622e6': 'ConvertConstraints',
  'ba18e6eae93342fd8774b3f3f132928a': 'FloorAdjuster', '49bb23f95a7baca4186efa68bc5891b6': 'GlobalCollider', 'd1d979d3cedd4ddd969f414e2ea04fb8': 'MMDLayerControl',
  '0adf335711644e34b6c635e94ae61fa7': 'MaterialSetter', 'b259b73280ead4e4fbbdafc5e29175d1': 'MaterialSwap', '97e46a47dd8a425eb4ce9411defe313d': 'MenuGroup',
  '1fad1419b52a42ae89b0df52eb861e47': 'MenuInstallTarget', '7ef83cb0c23d4d7c9d41021e544a1978': 'MenuInstaller', '3b29d45007c5493d926d2cd45a489529': 'MenuItem',
  '1bb122659f724ebf85fe095ac02dc339': 'MergeAnimator', '2df373bf91cf30b4bbd495e11cb1a2ec': 'MergeArmature', '229dd561ca024a6588e388160921a70f': 'MergeBlendTree',
  '762726b8618cac7419e39bdc2b572b3d': 'MeshCutter', '560fdafd46c74b2db6422fdf0e7f2363': 'MeshSettings', 'a8d5b07828ba4eefb9acc305478369d0': 'MoveIndependently',
  '4e6bb6a99e499d2489ccf296662fa3cd': 'MoveTo', 'cd2b9ca1994e4dfcb0745960305b0b5f': 'NativeFT', 'a162bb8ec7e24a5abcf457887f1df3fa': 'ObjectToggle',
  '1895bf16884f4064f8e9550e7493c205': 'OutfitRoot', 'a5bf908a199a4648845ebe2fd3b5a4bd': 'PBBlocker', '71a96d4ea0c344f39e277d82035bf9bd': 'Parameters',
  '8c8a67d5c01849629fa90c3b2eded93f': 'PlatformFilter', '34bd6a44656b4f2aa58598c1d54e2454': 'ReactiveMove', 'dc5f8bfae24244aeaedcd6c2bb7264f9': 'RemoveVertexColor',
  '04802bf95b218724a9f4b97003067857': 'RenameVRChatCollisionTags', '7e949680c0864ee7b441d9b2c93b890b': 'ReplaceObject', '09a660aa9d4e47d992adcac5a05dd808': 'ScaleAdjuster',
  '2db441f589c3407bb6fb5f02ff8ab541': 'ShapeChanger', '934543afe4744213b5621aa13a67e3b4': 'SyncParameterSequence', '89c938d7d8a741df99f2eda501b3a6fe': 'VRChatSettings',
  '33dac8cfeaeb4c399ddd90597f849f70': 'VisibleHeadAccessory', '0e2d9f1d69e34b92a96e6cc162770fad': 'WorldFixedObject', 'e113c01563a14226b5e863befe6fe769': 'WorldScaleObject',
}));
// Repackaged scripts can lose their GUID. Only trust a fully qualified Unity
// class identifier in the original namespace, never a filename or field alone.
const classes = new Map([...SCRIPTS.values()].map(kind => [`ModularAvatar${kind}`, kind]));
export function modularScript(data) {
  const known = SCRIPTS.get(data.m_Script?.guid);
  if (known) return known;
  const match = /^nadena\.dev\.modular-avatar\.core::nadena\.dev\.modular_avatar\.core\.(\w+)$/.exec(data.m_EditorClassIdentifier);
  return match && classes.get(match[1]);
}

// Read together with the ones they belong to, or only of use inside the editor.
const QUIET = new Set(['MenuGroup', 'MenuInstallTarget', 'Parameters', 'MenuItem', 'MenuInstaller', 'ConvertConstraints', 'SyncParameterSequence', 'OutfitRoot', 'MeshSettings', 'VRChatSettings']);
const LAYERS = { 0: 'Base', 2: 'Additive', 3: 'Gesture', 4: 'Action', 5: 'FX', 6: 'Sitting', 7: 'TPose', 8: 'IKPose' };
const CONTROLS = { 101: 'button', 102: 'toggle', 103: 'submenu', 201: 'two', 202: 'four', 203: 'slider' };
const TYPES = [null, 'int', 'float', 'bool'];
const AVATAR_ROOT = '$$$AVATAR_ROOT$$$', AVATAR_BONE = '$$AVATAR';
const MAX_ITEMS = 512;

const list = value => Array.isArray(value) ? value : [];
const on = value => !!value && value !== '0';
const text = value => (typeof value === 'string' && value.length <= 500 && !/[\x00-\x1f]/.test(value)) || Number.isFinite(value) ? String(value) : '';
const linked = ref => ref?.fileID && ref.fileID !== '0';
const leaf = path => path.split('/').at(-1);

export function readModular({ components, visited, target, warn, bones }, result) {
  const found = components.flatMap(doc => {
    const kind = modularScript(doc.data);
    return kind ? [{ doc, data: doc.data, kind }] : [];
  });
  if (!found.length) return;
  const { nodes, nodeOf } = readTree(visited), order = new Map(nodes.map((node, at) => [node, at]));
  for (const part of found) {
    part.node = nodeOf(part.doc.guid, part.data.m_GameObject?.fileID);
    part.owner = target(part.doc, part.data.m_GameObject);
    part.off = part.data.m_Enabled === 0;
  }
  const placed = found.filter(({ node, off }) => node && !off).sort((a, b) => order.get(a.node) - order.get(b.node));
  const at = Map.groupBy(placed, ({ node }) => node);
  const of = (node, kind) => at.get(node)?.find(part => part.kind === kind);
  const report = ({ kind, owner }, code) => result.unsupported.push({ code, feature: kind, owner });
  const asset = (part, ref) => linked(ref) ? { guid: ref.guid || part.doc.guid, fileID: ref.fileID } : null;

  // A part is saved as a link and as a path from the avatar down. Copies in other prefabs only have the path.
  function object(part, saved) {
    if (saved?.referencePath === AVATAR_ROOT) return { name: '', root: true };
    const path = text(saved?.referencePath);
    if (linked(saved?.targetObject)) {
      const name = target(part.doc, saved.targetObject);
      if (name) return { name, node: nodeOf(part.doc.guid, saved.targetObject.fileID) };
    }
    if (!path) return null;
    // Only one object with this name can be meant.
    const same = nodes.filter(({ name }) => name === leaf(path));
    return { name: leaf(path), path, node: same.length === 1 ? same[0] : undefined };
  }

  // ── Parameters ──
  const declared = Map.groupBy(placed.filter(({ kind }) => kind === 'Parameters').flatMap(part => list(part.data.parameters).map(entry => ({ part, entry }))), ({ entry }) => text(entry.nameOrPrefix));
  const scopes = new Map(placed.filter(({ kind }) => kind === 'Parameters').map((part, index) => [part.node, { index, entries: list(part.data.parameters).filter(({ nameOrPrefix }) => text(nameOrPrefix)) }]));
  const parameters = new Map();
  /** The name a parameter has outside, and what was set for it on the way. */
  function parameter(node, start) {
    let name = start;
    const known = {};
    for (const place of chainOf(node)) {
      const scope = scopes.get(place), entry = scope?.entries.find(item => !on(item.isPrefix) && text(item.nameOrPrefix) === name);
      if (!entry) continue;
      const type = TYPES[entry.syncType];
      if (type) Object.assign(known, { type, synced: !on(entry.localOnly) });
      known.declared = true;
      known.saved = on(entry.saved);
      // Older saves have no mark for an empty value.
      if (on(entry.hasExplicitDefaultValue) || (entry.hasExplicitDefaultValue === undefined && entry.defaultValue)) known.default = Number(entry.defaultValue) || 0;
      if (on(entry.internalParameter)) {
        // Only when somebody else uses the name too. Contacts and PhysBones then keep working with the saved name.
        if (declared.get(name).some(({ part }) => part.node !== place)) name = `${name}/${scope.index}`;
      } else if (text(entry.remapTo)) name = text(entry.remapTo);
    }
    return { name, ...known };
  }
  const renames = node => {
    const names = new Set(chainOf(node).flatMap(place => scopes.get(place)?.entries.map(({ nameOrPrefix }) => text(nameOrPrefix)) ?? []));
    return [...names].map(from => ({ from, to: parameter(node, from).name })).filter(({ from, to }) => from !== to);
  };
  function remember({ name, type, synced = true, saved = false, default: value }) {
    const known = parameters.get(name);
    if (!known) parameters.set(name, { name, type, default: value ?? 0, saved, synced });
    else Object.assign(known, { saved: known.saved || saved, synced: known.synced || synced, ...value !== undefined && { default: value } });
  }
  for (const [node, { entries }] of scopes) for (const entry of entries) {
    const full = parameter(node, text(entry.nameOrPrefix));
    if (full.type && !on(entry.isPrefix)) remember(full);
  }

  // ── Menu ──
  const items = new Map();
  for (const part of placed) {
    if (part.kind !== 'MenuItem') continue;
    const control = part.data.Control ?? {}, type = CONTROLS[control.type];
    const inner = text(control.parameter?.name);
    items.set(part.node, {
      part, type, name: text(part.data.label) || text(control.name) || part.node.name, control,
      value: Number(control.value ?? 1), automatic: on(part.data.automaticValue), isDefault: on(part.data.isDefault),
      parameter: inner ? parameter(part.node, inner) : type === 'toggle' || type === 'button' ? { name: `Item/${items.size + 1}` } : null,
    });
  }
  const reactive = new Set(['ObjectToggle', 'ShapeChanger', 'MaterialSetter', 'MaterialSwap']);
  const itemOf = node => chainOf(node).map(place => items.get(place)).find(item => item && item.type !== 'submenu');
  const used = new Set(placed.filter(({ kind }) => reactive.has(kind)).map(({ node }) => itemOf(node)).filter(Boolean));
  const switchesOf = Map.groupBy([...items.values()].filter(({ type, parameter: own }) => own && (type === 'toggle' || type === 'button')), ({ parameter: own }) => own.name);
  for (const [name, group] of switchesOf) {
    const taken = new Set(group.filter(({ automatic }) => !automatic).map(({ value }) => value));
    for (const item of group) {
      if (!item.automatic) continue;
      item.value = 1;
      while (group.length > 1 && taken.has(item.value)) item.value++;
      taken.add(item.value);
    }
    const [{ parameter: own, part }] = group, first = group.find(({ isDefault }) => isDefault);
    const type = own.type ?? parameters.get(name)?.type ?? (group.every(({ value }) => value === 1) ? 'bool' : 'int');
    if (own.declared && !own.type) continue;
    remember({ name, type, synced: own.synced ?? on(part.data.isSynced ?? 1), saved: own.saved ?? on(part.data.isSaved ?? 1), default: own.default ?? (first ? first.value : undefined) });
  }

  let budget = MAX_ITEMS;
  // folders are the submenus on the way, each with its name and the picture it has in the menu.
  const contents = (node, folders, into, seen) => {
    for (const child of node.children) add(child, folders, into, seen);
  };
  const names = folders => folders.map(folder => folder.name);
  const pictures = folders => folders.some(({ icon }) => icon) && { folderIcons: folders.map(({ icon }) => icon) };
  const menuOf = (ref, folders, into) => ({ ref, prefix: names(folders).join('/'), into, ...pictures(folders) });
  // A setting can point at another object whose children it shows.
  const childrenOf = (part, ref) => (linked(ref) && nodeOf(part.doc.guid, ref.fileID)) || part.node;
  function install(node, folders, into, seen) {
    const group = of(node, 'MenuGroup'), installer = of(node, 'MenuInstaller');
    if (items.has(node)) return add(node, folders, into, seen);
    if (group) return contents(childrenOf(group, group.data.targetObject), folders, into, seen);
    const ref = installer && asset(installer, installer.data.menuToAppend);
    if (ref) result.controllers.push({ ...bundle(installer), menus: [menuOf(ref, folders, into)] });
  }
  function add(node, folders, into, seen) {
    if (seen.has(node) || --budget < 0) return;
    const inside = new Set([...seen, node]), pull = of(node, 'MenuInstallTarget'), item = items.get(node);
    if (pull) {
      const from = linked(pull.data.installer) && placed.find(({ doc }) => doc.guid === (pull.data.installer.guid || pull.doc.guid) && doc.id === pull.data.installer.fileID);
      if (from) install(from.node, folders, into, inside);
      return;
    }
    if (!item?.type) return;
    const { part, type, control, name } = item;
    const icon = asset(part, control.icon);
    if (type === 'submenu') {
      const inner = [...folders, { name, icon }];
      if (on(part.data.MenuSource)) return contents(childrenOf(part, part.data.menuSource_otherObjectChildren), inner, into, inside);
      const ref = asset(part, control.subMenu);
      if (ref) result.controllers.push({ ...bundle(part), menus: [menuOf(ref, inner, into)] });
      return;
    }
    const sub = type === 'toggle' || type === 'button' ? [] : list(control.subParameters).map(entry => text(entry?.name) && parameter(node, text(entry.name)));
    for (const own of sub) if (own && !own.declared) remember({ name: own.name, type: 'float', synced: on(part.data.isSynced ?? 1), saved: on(part.data.isSaved ?? 1) });
    // A switch that nothing uses does nothing in the editor either, but its parameter may work an animation.
    result.menu.push({ folders: names(folders), ...pictures(folders), ...icon && { icon }, into, name, type, parameter: item.parameter?.name ?? '', value: item.value, sub: sub.map(own => own?.name ?? ''), labels: list(control.labels).map(label => text(label?.name)) });
  }
  const bundle = part => ({
    owner: part.owner, root: part.owner, controllers: [], menus: [], parameters: [], renames: renames(part.node), globalParameters: [], bindingRewrites: [],
    rootBindingsApplyToAvatar: false, allNonsyncedAreGlobal: true, ignoreSaved: false, overwriteLocomotion: false, toggleParameter: null,
  });
  result.menu = [];
  const pulled = new Set(placed.filter(({ kind }) => kind === 'MenuInstallTarget').map(({ data, doc }) => `${data.installer?.guid || doc.guid}:${data.installer?.fileID}`));
  for (const part of placed) {
    if (part.kind !== 'MenuInstaller' || pulled.has(`${part.doc.guid}:${part.doc.id}`)) continue;
    install(part.node, [], asset(part, part.data.installTargetMenu), new Set());
  }
  if (budget < 0) warn('reader-limit');

  // ── Clothes and animations ──
  const bone = index => bones[index] ?? '';
  Object.assign(result, { scales: [], blockers: [], headVisible: result.headVisible ?? [] });
  for (const part of placed) {
    const { data, kind, owner, node } = part;
    if (reactive.has(kind) || QUIET.has(kind)) continue;
    if (kind === 'MergeArmature') {
      const to = object(part, data.mergeTarget);
      if (!to || !owner) { report(part, 'missing-target'); continue; }
      result.links.push({
        type: 'armature', owner, prop: owner, targets: [{ bone: '', to: to.path ? '' : to.name, path: to.path ?? '' }, ...to.path ? [{ bone: '', to: to.name, path: '' }] : []], recursive: true,
        align: { position: false, rotation: false, scale: false }, keepOffsets: null, removePrefix: text(data.prefix), removeSuffix: text(data.suffix), forceOneWorldScale: false, removeParentConstraints: false,
      });
    } else if (kind === 'BoneProxy') {
      const path = text(data.subPath), name = bone(data.boneReference), mode = data.attachmentMode || 1;
      if (!owner || (!name && !path)) { report(part, 'missing-target'); continue; }
      result.links.push({
        type: 'armature', owner, prop: owner, targets: [{ bone: name, to: '', path: path === AVATAR_BONE ? '' : path }], recursive: false,
        align: { position: mode === 1 || mode === 3, rotation: mode === 1 || mode === 4, scale: on(data.matchScale) }, keepOffsets: null, removePrefix: '', removeSuffix: '', forceOneWorldScale: false, removeParentConstraints: false,
      });
    } else if (kind === 'BlendshapeSync') {
      for (const [base, rows] of Map.groupBy(list(data.Bindings), row => object(part, row?.ReferenceMesh)?.name ?? '')) {
        if (!base || !owner) { report(part, 'missing-target'); continue; }
        const plain = rows.filter(isStraight);
        if (plain.length < rows.length) report(part, 'option-remap-curve');
        const pairs = plain.map(row => ({ from: text(row.Blendshape), to: text(row.LocalBlendshape) || text(row.Blendshape) })).filter(({ from }) => from);
        if (pairs.length) result.links.push({ type: 'blendshape', owner, base, renderers: [owner], includeAll: false, exactMatch: true, pairs });
      }
    } else if (kind === 'MergeAnimator') {
      const ref = asset(part, data.animator), layer = LAYERS[data.layerType], absolute = data.pathMode === 1, root = !absolute && object(part, data.relativePathRoot);
      if (!ref || !layer) { report(part, 'missing-asset'); continue; }
      const place = root ? root.name : owner;
      result.controllers.push({ ...bundle(part), owner: absolute ? '' : place, root: absolute ? '' : place, controllers: [{ ref, layer }], priority: Number(data.layerPriority) || 0, replace: data.mergeAnimatorMode === 1, matchWriteDefaults: on(data.matchAvatarWriteDefaults) });
    } else if (kind === 'MergeBlendTree') {
      const absolute = data.PathMode === 1, root = !absolute && object(part, data.RelativePathRoot), ref = asset(part, linked(data.Motion) ? data.Motion : data.BlendTree);
      if (!ref) { report(part, 'missing-asset'); continue; }
      const place = root ? root.name : owner;
      // These go below everything else that is added.
      result.controllers.push({ ...bundle(part), owner: absolute ? '' : place, root: absolute ? '' : place, controllers: [{ ref, layer: 'FX', motion: true }], priority: -1e9 });
    } else if (kind === 'ScaleAdjuster') {
      const [x, y, z] = ['x', 'y', 'z'].map(axis => Number(data.m_Scale?.[axis] ?? 1));
      if (!owner || ![x, y, z].every(Number.isFinite)) report(part, 'missing-target');
      else if (x !== 1 || y !== 1 || z !== 1) result.scales.push({ target: owner, x, y, z });
    } else if (kind === 'PBBlocker') {
      if (owner) result.blockers.push(owner);
    } else if (kind === 'VisibleHeadAccessory') {
      if (owner && !result.headVisible.includes(owner)) result.headVisible.push(owner);
    } else report(part, `feature-${kind.replace(/([a-z\d])([A-Z])/g, '$1-$2').toLowerCase()}`);
  }
  // Lower numbers go first. The avatar's own controller has number 0 and goes before others with that number.
  result.controllers.sort((a, b) => Number(b.replace ?? false) - Number(a.replace ?? false) || (a.priority ?? 0) - (b.priority ?? 0));

  // ── Reactions ──
  const parts = placed.filter(({ kind }) => reactive.has(kind)).map(part => {
    const { data, kind, node } = part, rows = kind === 'MaterialSwap' ? [] : list(kind === 'ShapeChanger' ? data.m_shapes ?? data.Shapes : data.m_objects ?? data.Objects), effects = [];
    // A swap is for every part that wears the first material, which only the importer knows.
    for (const row of kind === 'MaterialSwap' ? list(data.m_swaps) : []) {
      const from = asset(part, row?.From), material = asset(part, row?.To), limited = linked(data.m_root?.targetObject) || text(data.m_root?.referencePath);
      const under = limited ? object(part, data.m_root)?.name : '';
      if (under === undefined) report(part, 'missing-target');
      else if (from && material) effects.push({ key: `swap ${under} ${from.guid} ${from.fileID}`, action: { type: 'swap', target: under, from, material } });
    }
    for (const row of rows) {
      const to = object(part, row?.Object);
      if (!to?.name) { report(part, 'missing-target'); continue; }
      if (kind === 'ObjectToggle') {
        const own = to.node ?? { name: to.name, active: true, parent: null, children: [] };
        effects.push({ key: `active ${to.name}`, node: own, action: { type: 'active', target: to.name, state: on(row.Active) ? 'on' : 'off' } });
      } else if (kind === 'ShapeChanger') {
        const shape = text(row.ShapeName);
        // "Delete" hides what a shape shrinks. The full shape shrinks it to nothing.
        if (shape) effects.push({ key: `shape ${to.name} ${shape}`, action: { type: 'blendShape', renderer: to.name, shape, value: row.ChangeType === 1 ? Number(row.Value) || 0 : 100 } });
      } else {
        const material = asset(part, row.Material), slot = Number(row.MaterialIndex) || 0;
        if (!material) report(part, 'missing-asset');
        else effects.push({ key: `material ${to.name} ${slot}`, action: { type: 'material', renderer: to.name, slot, material } });
      }
    }
    const item = itemOf(node);
    return { node, inverted: on(data.m_inverted), item: item?.parameter && (item.type === 'toggle' || item.type === 'button') ? { parameter: item.parameter.name, value: item.value } : null, effects };
  }).filter(({ effects }) => effects.length);
  const defaults = Object.fromEntries([...parameters.values()].map(({ name, default: value }) => [name, value]));
  const { reactions, follows, limited } = solveReactions(parts, defaults);
  if (limited) report({ kind: 'ObjectToggle', owner: '' }, 'reaction-limit');
  result.reactions = reactions.map(({ parameters: names, states }) => ({
    states: states.map(({ when, ...state }) => ({ ...state, when: names.map(name => ({ parameter: name, type: parameters.get(name)?.type ?? 'bool', value: when[name] })) })),
  }));
  result.follows = follows.map(({ objects, ...rest }) => ({ ...rest, objects: objects.filter(({ outside }) => !outside).map(({ name }) => name).filter(Boolean) })).filter(({ objects }) => objects.length);
  // Items without a use would only fill the menu with buttons that do nothing.
  const works = new Set([...used].map(({ parameter: own }) => own?.name));
  result.menu = result.menu.filter(({ parameter: own }) => !own.startsWith('Item/') || works.has(own));
  const shown = new Set([...result.menu.map(({ parameter: own }) => own), ...result.reactions.flatMap(({ states }) => states[0].when.map(({ parameter: own }) => own))]);
  result.parameters = [...parameters.values()].filter(({ name }) => !name.startsWith('Item/') || shown.has(name));
}

// The curve of a shape link that copies the value as it is.
function isStraight({ RemapCurveIsValid, RemapCurve }) {
  const keys = list(RemapCurve?.m_Curve);
  return !on(RemapCurveIsValid) || !keys.length || keys.every(({ time, value, inSlope, outSlope }) => time === value && inSlope === 1 && outSlope === 1);
}
