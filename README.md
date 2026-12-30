# Avatar Bridge

An independent, data-only reader for avatar assets serialized by the Unity Editor for VRChat. It builds a versioned description of native dynamics and switches. It does not launch the editor, execute imported code, fetch dependencies, upload files or provide an SDK.

## Use

Install with `bun install --frozen-lockfile` and run `bun test`. The tests use original, synthetic examples and do not require a game account.

```js
import { createReader } from 'avatar-bridge';

// Text assets indexed by GUID, not by filename. Supply the selected prefab and source model GUIDs.
const read = createReader(files);
const { version, controls, dynamics, features, warnings } = read({ root, model, meta });
```

`files` is a `Map<string, string>` with the selected prefab, nested prefabs, expression assets, controllers and animation clips. `meta` is the source model's optional import metadata. Use a new reader per archive. `readAvatar({ files, root, model, meta })` is the single-selection equivalent.

| Input | Version 1 output |
| --- | --- |
| PhysBones and linked colliders | `dynamics.bones` and `dynamics.colliders`, including local-space values, filters, curves and collider indices |
| Expression menus and parameter assets | `controls.parameters` in source order for the accepted controls, including defaults, saved and sync flags |
| Independent Boolean and integer FX switches | `controls.toggles` with submenu paths and on/off writes for active state, renderer visibility and blend shapes |
| Saved prefab settings on avatars made with VRCFury | Optional `features` with `toggles`, `gestures`, `links`, `controllers` and `unsupported` |
| Ambiguous, unsupported or missing settings | `warnings` with stable reason codes, not user data |

The reader does not run an editor plug-in. A switch or gesture contains `actions` for visibility, scale, blend shapes, material slots and clips. Links describe skeleton attachments and matching blend shapes. Controllers name their menu, parameter and animation files. Resolve their `{guid, fileID}` pairs against the selected archive and check `features.unsupported` before building. An entry names the affected feature and why it could not be read. Treat names and paths as untrusted input.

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

Only text serialization is supported. This is not a general animator, a replacement for third-party editor plugins or a complete prefab importer. Complex overrides, multiple copies of one nested prefab, animations that vary over time, controllers that depend on multiple parameters, and scripts that generate assets during a build are not equivalent to simple switches. Review warnings before building.

Use the **Issues** tab to report problems. Share the platform, reader version, reference code and expected behaviour. Do not attach purchased assets, private models, account data or logs. Only submit examples you have permission to publish.

These materials are not sponsored by or affiliated with Unity Technologies or its affiliates. Unity is a trademark or registered trademark of Unity Technologies or its affiliates in the U.S. and elsewhere. This project is independent of VRChat Inc. and is not endorsed by it.
