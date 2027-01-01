# Avatar Bridge

Repair a **copy** of a VRChat avatar from the settings and assets that survived. Start with the prefab, not an exported mesh. If the original FX controller still works, both repair tools keep using it so its clips, curves and timing stay intact.

**[Unity Editor](#unity-editor)** · **[Command line](#command-line)** · **[What can be repaired](#what-can-be-repaired)** · **[Reader support](#reader-support)** · **[API](#reader-api)**

> **0.4 preview** · The editor tool and generated assets have not been tested in Unity or VRChat. Back up your project. Only open projects you trust: Unity can run editor scripts when it imports a project. Neither repair tool uploads an avatar.

## Unity Editor

1. Download **AvatarBridge.unitypackage** from **Releases**. In a Unity 2022.3 avatar project with the VRChat Avatars SDK installed, choose **Assets → Import Package → Custom Package**. Alternatively, put [the editor script](unity/Editor/AvatarBridgeRepair.cs) in `Assets/AvatarBridge/Editor/`. Use one method, not both.
2. In the **Project** window, select the avatar's `.prefab`, not a scene instance or FBX.
3. Choose **Tools → Avatar Bridge → Repair a copy**. Read the results in the Console. If something changed, look next to the original for a new **Repaired** folder.
4. Try the copy in a separate scene. Check controls at their default values, switch outfits, test lip sync and inspect materials. Use the SDK's **Build & Test** before publishing. Check each target platform separately.

The new prefab still shares surviving controllers, clips, textures and other dependencies with the original. Editing a shared asset affects both. Missing scripts are left in place to preserve their settings and can still block an upload.

<details>
<summary>Run the same repair in Unity batch mode</summary>

With the tool installed and the project closed, run the Unity executable with:

```sh
Unity -batchmode -projectPath "/path/to/project" \
  -executeMethod AvatarBridge.AvatarBridgeRepair.RunBatch \
  -avatarBridgePrefab "Assets/Avatar/Hero.prefab" -logFile -
```

The tool exits with `0` on completion (including no change) and `1` on failure. Look for `[Avatar Bridge]` in the output. Completion does not mean the SDK will accept the avatar.
</details>

## Command line

Use this for a **text-serialized Unity project**, not a `.unitypackage` archive. It runs locally without opening Unity or running the project's scripts. Install [Bun](https://bun.sh), download and extract this repository, close Unity, then run these commands from the extracted directory:

```sh
bun install --frozen-lockfile --ignore-scripts
bun run repair --project "/path/to/project" "Assets/Avatar/Hero.prefab" --dry-run
```

Remove `--dry-run` to write `Hero.repaired.prefab` and any new `.asset` and `.meta` files beside the original. Existing files are never overwritten. No changes means no output files. A partial repair can still list missing references.

| Exit | Meaning |
| --- | --- |
| `0` | Wrote or planned a repair, or found no missing GUIDs to repair |
| `1` | Refused input or file error |
| `2` | Incorrect arguments |
| `3` | Missing references, no repair possible |

## What can be repaired

| What broke | Unity Editor | Command line |
| --- | --- | --- |
| Menu missing | Infers controls from declared inputs used by custom controllers | Needs the parameter asset and working FX layer. Rebuilds supported switches and radial controls |
| Parameters missing | Reads surviving menu and submenu inputs, using controller types and defaults where possible | Needs the menu and FX layer. Restores supported controls, lists unresolved names |
| Both missing | Can infer controls from controller usage alone. Review for unintended internal inputs | No inference without a surviving expression asset |
| Missing submenu | Places recovered controls in the first broken submenu, reports remaining gaps | No |
| Lost reference with a saved path | No | Reconnects `id: GUID\|path` followed by `objRef` to a unique matching main `.anim`, `.mat`, `.controller` or `.asset` object. No guessed sub-assets |
| Missing lip-sync mesh | Relinks only if one skinned mesh has every named viseme or jaw shape | No |
| Pink material with a missing shader | Tries the installed shader named by `OriginalShader`, otherwise makes a PC Standard copy if a main texture survives | No |
| Missing mesh, texture, animation, controller or arbitrary plugin code | Cannot recreate absent originals | Cannot recreate absent originals |

**Fidelity depends on what survived.** A reconnected file keeps its contents. Inferred menus cannot recover original icons, order, labels or momentary button behavior. Boolean inputs become toggles, integer choices use transition values, and float controls become radial sliders. `/` separates folders. New parameters are unsaved. The editor makes additions local-only beyond 256 synced bits; the CLI warns about oversize synced layouts. Compare parameter order and sync settings on PC and Quest.

The Standard fallback can carry tint, tiling, normal maps, emission and alpha handling, not custom lighting, outlines or two-sided rendering. Material-swap clips still reference their original assets. The CLI only changes the selected prefab, not variants' inherited descriptors, nested files or controller contents. It needs broken references, not fields deliberately set to None. Missing scripts can prevent Unity from saving inherited changes.

## Reader support

The [Bun library](src/index.js) is for **importer developers**. It reads serialized data without loading plugins. These capabilities are **not** a list of repairs the Unity package or CLI installs. An importer must bind the results to its model and build the runtime components.

| Source | What the reader returns |
| --- | --- |
| Native expressions and FX | Menu paths, parameter defaults, saved and sync flags, independent Bool and Int switches affecting active state, renderer visibility and blend shapes. Missing-half recovery includes supported 1D float blend trees |
| Original animation assets | Layer and mask links, controllers, clips, blend trees, expression files and materials. Allowlisted SDK state behaviours survive. Unknown behaviours and animation events are removed |
| PhysBones | Bones, collider indices, filters, curves and local-space settings. Native bones take priority over legacy components on the same root |
| Dynamic Bone | Converts roots, exclusions, damping, elasticity, stiffness, inertia, vertical gravity, radii, distribution curves, end offsets and linked sphere, capsule and plane colliders to PhysBone data. Motion is approximate: relative tip lengths, tapered capsules, forces, friction, axis locks and distance-based disabling do not transfer exactly |
| Added objects | Groups, colliders, sounds, particles, lights, stations, contact senders and receivers, supported Unity and VRChat constraints |
| VRCFury | Toggle including icon references, Gesture Driver, Armature Link, Blend Shape Link, Full Controller and Show In First Person settings. Supported actions: objects, blend shapes, scale, clips, material slots and scalar material properties. Includes supported local/remote and platform splits |
| Modular Avatar | Menu items and installers, control and folder icon references, parameters, object/shape/material changes and swaps, armature merges, bone proxies, blend shape sync, merged animators and blend trees, scale adjusters, PhysBone blockers and visible head accessories |
| Missing GoGo Loco or VRLabs Marker controller | Recognized path produces a `locomotion` or `marker` replacement **request**, not the original controller or a bundled recreation |
| Materials | Parses saved properties. Maps supported base, second and third texture layers, decal masks, shade, normal, both emission layers, AudioLink glow, matcap, rim, outline, culling and alpha settings to an approximate lilToon material. No shaders are included |
| VRCQuestTools and FaceEmo | Marks supported PC-only PhysBones. Reads surviving native assets, not editor projects or conversion pipelines |
| Other components | Reports unknown scripts and unsupported options where identifiable. Does not execute scripts, restore purchases or infer arbitrary code from a name |

Examples of unsupported options include security toggles, custom toggle transition actions, gesture locks and some nested prefab overrides. A single plugin can contain both supported and unsupported features. Inspect the report for each avatar.

## Reader API

```js
import { createReader } from 'avatar-bridge';

// One reader per archive. All GUIDs and file IDs are strings.
const read = createReader(files, { paths, names, models });
const result = read({ root, model, meta });
const { controls, dynamics, features, replacements, scripts, warnings } = result;
```

`files` maps GUIDs to Unity text. `root` and `model` identify the selected prefab and source model. `meta` is optional model import text. Optional `paths` and `names` map GUIDs to archive paths and script filenames; `models` lists model GUIDs. `readAvatar({ files, root, model, meta })` is the single-selection form.

<details>
<summary>Binding, preserving originals and handling partial results</summary>

- `controls.parameters` and `controls.toggles` describe accepted switches and their on/off writes. Keep the original FX layer when adding missing `features.menu` or `features.parameters`.
- `features` can also describe `toggles`, `gestures`, `links`, `controllers`, `scales`, `blockers` and `headVisible`. Resolve `{ guid, fileID }` against this archive only. Apply `platform` (`pc`, `quest`) and `audience` (`local`, `remote`) without changing parameter order. `materialFloat` targets a named renderer or all matching renderers.
- `reactions` enumerate states for combinations of `when` inputs. `start` marks the initial state and `original: true` restores a value. `follows` attach changes to animations showing or hiding their objects. A `swap` replaces matching slots below its target. `motion: true` marks an always-playing clip or tree.
- `readAvatarLayers(containers)` reads outermost-first descriptor overrides. Pass layer controllers, masks, menu and parameters to `copyBehaviourAssets({ start, open, rename, keep, installed })`. `open(guid)` returns `{ name, extension, text }` or null. `rename(guid)` must allocate a fresh GUID. Inspect `files`, `links` and `lost`.
- `readAddedObjects(containers, model)` returns added parts and bindings. Resolve signed `@id:<fileID>` and `@id:<guid>/<fileID>` references on the correct model. Remap local coordinates after changing bones. Unity material slots follow first face use, omitting unused slots.
- `parseMaterial(text)` reads `.mat` properties. `matchMaterial(text)` returns fallback settings, effects and a shine hint.
- Surface `warnings`, `features?.unsupported`, `scripts` and `lost`. Treat names, paths and settings as untrusted. Bound archive extraction and isolate the reader. Binary data, repeated nested prefabs and complex overrides can prevent recovery.
</details>

## Compare renders

Capture a working original and a repaired copy as two folders of matching PNG filenames. Use the same camera, lighting, pose, animation time, resolution and platform. Include a blink, speech shapes, side views and each outfit state you care about. From this checkout after `bun install`:

```sh
bun run compare ./reference ./repaired ./differences
```

The optional third path must be new. It receives transparent overlays for changed frames, from yellow for small channel differences to red for large ones. The JSON report lists the changed pixel count and largest channel difference (0–255). Exit `0` means matching decoded pixels, `1` means changed, missing, extra or resized frames, and `2` means invalid input. RGB under zero alpha on both sides is ignored. Only top-level PNGs are compared, one pair at a time. This does not launch Unity or prove behavior between frames.

## Development

| Folder | Contents |
| --- | --- |
| [src](src/) | Reader, original-asset filters and material matching |
| [cli](cli/) | Offline repair and Unity package builder |
| [unity/Editor](unity/Editor/) | Editor-only C# tool |
| [tests](tests/) | Synthetic fixtures and recovery tests |

Run `bun test` after installation. `bun run package` builds `AvatarBridge.unitypackage` with the editor script and [MIT license](LICENSE) only. Neither command runs Unity.

Report a problem under **Issues** with tool version, platform, expected behavior and a minimal example you created. Never post private files, account data, logs or purchased assets. This independent project includes no third-party plugin code or assets and is not affiliated with Unity Technologies or VRChat Inc.
