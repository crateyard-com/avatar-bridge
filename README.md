# Avatar Bridge

An independent, data-only reader for avatar assets serialized by the Unity Editor for VRChat. It builds a versioned description of native dynamics and switches. It does not launch the editor, execute imported code, fetch dependencies, upload files or provide an SDK.

## Use

Install with `bun install --frozen-lockfile` and run `bun test`. The tests use original, synthetic examples and do not require a game account.

```js
import { createReader } from 'avatar-bridge';

// Text assets indexed by GUID, not by filename. Supply the selected prefab and source model GUIDs.
const read = createReader(files);
const { version, controls, dynamics, warnings } = read({ root, model, meta });
```

`files` is a `Map<string, string>` with the selected prefab, nested prefabs, expression assets, controllers and animation clips. `meta` is the source model's optional import metadata. Use a new reader per archive. `readAvatar({ files, root, model, meta })` is the single-selection equivalent.

| Input | Version 1 output |
| --- | --- |
| PhysBones and linked colliders | `dynamics.bones` and `dynamics.colliders`, including local-space values, filters, curves and collider indices |
| Expression menus and parameter assets | `controls.parameters` in source order for the accepted controls, including defaults, saved and sync flags |
| Independent Boolean and integer FX switches | `controls.toggles` with submenu paths and on/off writes for active state, renderer visibility and blend shapes |
| Ambiguous, unsupported or missing settings | `warnings` with stable reason codes, not user data |

The caller must unpack safely, cap inputs, validate the output against the final model and check platform limits. Resolve `@id:` references against the original model using signed decimal IDs. Match paths unambiguously, remap local coordinates when changing bones, and keep the same parameter layout across platforms. Never treat partial recovery as an exact copy. The reader limits indexed text, object counts, prefab depth and controller work; run it in an isolated worker for untrusted inputs.

## Boundaries

Only text serialization is supported. This is not a general animator, a replacement for third-party editor plugins or a complete prefab importer. Complex overrides, multiple copies of one nested prefab, animations that vary over time, controllers that depend on multiple parameters, and scripts that generate assets during a build are not equivalent to simple switches. Review warnings before building.

Use the **Issues** tab to report problems. Share the platform, reader version, reference code and expected behaviour. Do not attach purchased assets, private models, account data or logs. Only submit examples you have permission to publish.

These materials are not sponsored by or affiliated with Unity Technologies or its affiliates. Unity is a trademark or registered trademark of Unity Technologies or its affiliates in the U.S. and elsewhere. This project is independent of VRChat Inc. and is not endorsed by it.
