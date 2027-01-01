# Avatar Bridge

**An open replacement for the editor plugins VRChat avatars depend on.**

Many avatars are built with scripts from paid or separate Unity plugins. VRChat does not run those scripts. They only work when the plugin is installed and turns them into normal VRChat parts before the upload. Without the plugin, the menu, toggles, clothes or movement of the avatar are simply gone.

Avatar Bridge fills that gap:

1. **Read** the settings each script saved on the avatar, without the plugin and without running any code.
2. **Describe** what they do in plain data: menus, toggles, gestures, clothing links, physics, materials.
3. **Rebuild** the same result with parts VRChat runs by itself. Your own importer does this step from the description.
4. **Report** every script that is not supported yet, with its name, settings and what it points at, so support can be added.

Everything here is written from scratch, from the settings saved in an avatar, public manuals and what can be seen in game. It contains no code, animations or pictures from any plugin, and you do not need the plugin to use it.

## What works

| Made with | Status |
| --- | --- |
| VRChat's own menus, animation layers, PhysBones, contacts, constraints, seats | Read, or copied as they are |
| VRCFury | Toggles, gestures, clothing links, shape links and added controllers. The rest is listed in `features.unsupported` |
| Modular Avatar | Menus, parameters, object, shape and material changes with every combination worked out, clothing links, bone proxies, shape links, added controllers and motions, bone sizes, PhysBone blockers and parts seen in first person. The rest is listed |
| lilToon | Material settings are read |
| Other shaders | Matched to the closest lilToon look when there is proof in the material |
| VRCQuestTools | PhysBones an avatar only has on PC get `pcOnly: true`. Settings for the editor are passed over |
| FaceEmo | The menu and animations it made come along, and what it keeps for itself is passed over |
| Dynamic Bones | Found and reported, not converted here |
| Any other script | Listed in `scripts` with its settings |

Missing something? Open an issue with the entry from `scripts`. That is what we work from.

## Use

Install with `bun install --frozen-lockfile` and run `bun test`. The tests use original, synthetic examples and do not require a game account.

```js
import { createReader } from 'avatar-bridge';

// Text assets indexed by GUID, not by filename. Supply the selected prefab and source model GUIDs.
const read = createReader(files);
const { version, controls, dynamics, features, scripts, warnings } = read({ root, model, meta });
```

`files` is a `Map<string, string>` with the selected prefab, nested prefabs, expression assets, controllers and animation clips. `meta` is the source model's optional import metadata. Use a new reader per archive. `readAvatar({ files, root, model, meta })` is the single-selection equivalent.

| Input | Version 1 output |
| --- | --- |
| PhysBones and linked colliders | `dynamics.bones` and `dynamics.colliders`, including local-space values, filters, curves and collider indices |
| Expression menus and parameter assets | `controls.parameters` in source order for the accepted controls, including defaults, saved and sync flags |
| Independent Boolean and integer FX switches | `controls.toggles` with submenu paths and on/off writes for active state, renderer visibility and blend shapes |
| Saved prefab settings on avatars made with VRCFury or Modular Avatar | Optional `features` with `toggles`, `gestures`, `links`, `controllers` and `unsupported` |
| Modular Avatar only | Also `menu`, `parameters`, `reactions`, `follows`, `scales`, `blockers` and `headVisible` in `features` |
| Scripts nothing here rebuilds yet | Optional `scripts`, see below |
| Ambiguous, unsupported or missing settings | `warnings` with stable reason codes, not user data |

The reader does not run an editor plug-in. A switch or gesture contains `actions` for visibility, scale, blend shapes, material slots and clips. Links describe skeleton attachments and matching blend shapes. Controllers name their menu, parameter and animation files. Resolve their `{guid, fileID}` pairs against the selected archive and check `features.unsupported` before building. An entry names the affected feature and why it could not be read. Treat names and paths as untrusted input.

A reaction is a finished table: `states` has one entry for every combination of the parameters in `when`, with everything that is then different, so an importer writes one animation per state. `start` marks the state the avatar begins in, and an action with `original: true` puts back what the avatar had. `follows` are changes that go with an object no menu item switches: add them to every animation that shows or hides one of `objects`. A `swap` action changes every slot that wears the material `from`, below `target` when it has one. A controller with `motion: true` is a clip or blend tree that always plays.

Clothes often have a model file of their own. Give `createReader(files, { models })` the GUIDs of all model files in the archive. Parts of those are then named `@id:<guid>/<fileID>`.

Pass `paths` as a map of GUID to archive name to reconnect a missing main asset by its exact saved path. The original ID wins. Ambiguous paths and sub-assets are never guessed. `replacements` identifies missing marker or locomotion controllers for the importer to rebuild. A saved menu or parameter file and a working FX controller can supply the missing half of a switch or radial control in `features.menu` or `features.parameters`. Keep the original FX layer.

Actions can specify `platform` (`pc` or `quest`) and `audience` (`local` or `remote`). Keep the parameter order identical on both platforms and use the viewer's `IsLocal` flag for audience changes. A `materialFloat` action animates `property` to `value` on `renderer`, or all matching renderers if omitted.

## Scripts that are not supported yet

```js
const read = createReader(files, { names }); // names: Map of script GUID to file name, when the archive has the file
read({ root, model, meta }).scripts;
// [{ id, name, assembly, count: 2, reasons: [], uses: ['AnimationClip', 'SkinnedMeshRenderer'],
//    settings: { speed: { type: 'number', values: [2, 5] }, 'rows[].clip': { type: 'link to AnimationClip' } } }]
```

`settings` are the inputs. `uses` are the kinds of objects the script points at, which is what it can read or change. What it is meant to do cannot be read from a file, so that is for a person to add. Texts are left out, because people type names and paths there. The code of a script is never read.

## Originals

`readAvatar` describes simple switches. These copy what an avatar already has, word for word, so timings, curves and blending stay the same. Every script, event and object that is not on their short lists is taken out.

```js
import { copyBehaviourAssets, readAddedObjects, readAvatarLayers } from 'avatar-bridge';

// Prefabs and scenes of one avatar, the outermost first.
const { layers, menu, parameters } = readAvatarLayers(containers);
const start = [...layers.flatMap(({ controller, mask }) => [controller, mask]), menu, parameters].filter(Boolean);
const { files, links, lost } = await copyBehaviourAssets({ start, open, rename, keep, installed });
const { groups } = readAddedObjects(containers, model);
```

| Function | Gives |
| --- | --- |
| `readAvatarLayers` | The controller and mask of each layer, the menu and the parameters, with the changes outer prefabs make |
| `copyBehaviourAssets` | Controllers, clips, masks, blend trees, menus and materials under new GUIDs, and `lost` with a reason code for what did not pass |
| `readAddedObjects` | Sounds, particles, lights, contacts and constraints on added objects or on bones, with every link into the model written down |
| `parseMaterial` | Everything a `.mat` file holds, whatever its shader is |
| `matchMaterial` | lilToon settings for a material whose shader is missing. An effect counts only with proof that it is in use, because materials keep the settings of shaders they had before |

`open(guid)` returns `{ name, extension, text }` or null. `rename(guid)` must give a new GUID, so an archive can never replace a file of the project.

## Material slots

Prefabs and clips number the materials of a mesh as the editor does, which is not always the order in the FBX file. The editor numbers them in the order the faces first use them, and leaves out slots without faces. Reorder the slots before applying `m_Materials.Array.data[n]`.

## Limits

The caller must unpack safely, cap inputs, validate the output against the final model and check platform limits. Resolve `@id:` references against the original model using signed decimal IDs. Match paths unambiguously, remap local coordinates when changing bones, and keep the same parameter layout across platforms. Never treat partial recovery as an exact copy. The reader limits indexed text, object counts, prefab depth and controller work; run it in an isolated worker for untrusted inputs.

## Boundaries

Only files saved as text can be read. Some things are not rebuilt yet: complex overrides and several copies of one nested prefab. `controls` describes simple switches only. Animations that change over time and controllers with several parameters are copied whole instead, see Originals. Always show `warnings`, `features.unsupported` and `scripts` to the owner of the avatar, so nothing goes missing silently.

Use the **Issues** tab to report problems. Share the platform, reader version, reference code and expected behaviour. Do not attach purchased assets, private models, account data or logs. Only submit examples you have permission to publish.

These materials are not sponsored by or affiliated with Unity Technologies or its affiliates. Unity is a trademark or registered trademark of Unity Technologies or its affiliates in the U.S. and elsewhere. This project is independent of VRChat Inc. and is not endorsed by it.
