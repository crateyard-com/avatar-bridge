// Repairs a copy of a VRChat avatar prefab with what the avatar itself still holds. Nothing is taken from anywhere else.
//
// Needs Unity 2022.3 and the VRChat Avatars SDK. Put this file in a folder named Editor.
// In the editor: select a prefab in the Project window, then Tools > Avatar Bridge > Repair a copy.
// Batch mode: Unity -batchmode -projectPath <project> -executeMethod AvatarBridge.AvatarBridgeRepair.RunBatch
//             -avatarBridgePrefab Assets/<path>.prefab -logFile -
//
// The original prefab and everything it points at are only read. Results go into a new folder next to the prefab.
// Scripts that are not there are left in place, because their settings can still be read once they are back.

using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Linq;
using System.Text;
using System.Text.RegularExpressions;
using UnityEditor;
using UnityEditor.Animations;
using UnityEngine;
using VRC.SDK3.Avatars.Components;
using VRC.SDK3.Avatars.ScriptableObjects;
using VRC.SDKBase;
using Control = VRC.SDK3.Avatars.ScriptableObjects.VRCExpressionsMenu.Control;
using Declaration = VRC.SDK3.Avatars.ScriptableObjects.VRCExpressionParameters.Parameter;
using Kind = VRC.SDK3.Avatars.ScriptableObjects.VRCExpressionParameters.ValueType;
using Object = UnityEngine.Object;

namespace AvatarBridge
{
    public static class AvatarBridgeRepair
    {
        const string MenuPath = "Tools/Avatar Bridge/Repair a copy";
        const string Tag = "[Avatar Bridge] ";
        const string Argument = "-avatarBridgePrefab";

        // VRChat sets these itself, so they are never declared and never get a menu item.
        static readonly HashSet<string> BuiltIn = new HashSet<string>
        {
            "IsLocal", "Viseme", "Voice", "GestureLeft", "GestureRight", "GestureLeftWeight", "GestureRightWeight",
            "AngularY", "VelocityX", "VelocityY", "VelocityZ", "VelocityMagnitude", "Upright", "Grounded", "Seated", "AFK",
            "TrackingType", "VRMode", "MuteSelf", "InStation", "Earmuffs", "IsOnFriendsList", "AvatarVersion",
            "IsAnimatorEnabled", "PreviewMode", "ScaleModified", "ScaleFactor", "ScaleFactorInverse",
            "EyeHeightAsMeters", "EyeHeightAsPercent",
        };

        // VRChat's own menus use these. Without a menu or a declaration that asks for one, it is left alone.
        static readonly HashSet<string> Reserved = new HashSet<string> { "VRCEmote", "VRCFaceBlendH", "VRCFaceBlendV" };

        public sealed class Result
        {
            /// <summary>The new prefab, or null when there was nothing to repair.</summary>
            public string Prefab;
            public readonly List<string> Notes = new List<string>();

            public override string ToString()
            {
                var text = new StringBuilder(Tag).Append(Prefab == null ? "Nothing to repair." : "Repaired copy: " + Prefab);
                foreach (var note in Notes) text.Append("\n- ").Append(note);
                return text.ToString();
            }
        }

        [MenuItem(MenuPath, true)]
        static bool CanRepairSelection() => IsPrefabPath(AssetDatabase.GetAssetPath(Selection.activeObject));

        [MenuItem(MenuPath)]
        static void RepairSelection()
        {
            try
            {
                var result = Repair(AssetDatabase.GetAssetPath(Selection.activeObject));
                Debug.Log(result.ToString());
                if (result.Prefab != null) EditorGUIUtility.PingObject(AssetDatabase.LoadAssetAtPath<GameObject>(result.Prefab));
                EditorUtility.DisplayDialog("Avatar Bridge",
                    (result.Prefab == null ? "Nothing to repair." : "Made a repaired copy:\n" + result.Prefab) + "\n\nDetails are in the Console.", "OK");
            }
            catch (Exception error)
            {
                Debug.LogException(error);
                EditorUtility.DisplayDialog("Avatar Bridge", "The repair failed and no copy was kept.\n\n" + error.Message, "OK");
            }
        }

        /// <summary>Entry point for -executeMethod. Ends the editor with 0 on success and 1 on failure.</summary>
        public static void RunBatch()
        {
            var code = 1;
            try
            {
                var arguments = Environment.GetCommandLineArgs();
                var at = Array.IndexOf(arguments, Argument);
                if (at < 0 || at + 1 >= arguments.Length) throw new ArgumentException($"Give the prefab as {Argument} Assets/<path>.prefab");
                Debug.Log(Repair(arguments[at + 1]).ToString());
                code = 0;
            }
            catch (Exception error)
            {
                Debug.LogError(Tag + "Failed: " + error);
            }
            EditorApplication.Exit(code);
        }

        static bool IsPrefabPath(string path) =>
            !string.IsNullOrEmpty(path) && path.StartsWith("Assets/", StringComparison.Ordinal)
            && !path.Contains('\\') && !path.Split('/').Any(part => part == ".." || part == "." || part.Length == 0)
            && path.EndsWith(".prefab", StringComparison.OrdinalIgnoreCase);

        public static Result Repair(string source)
        {
            if (EditorApplication.isPlayingOrWillChangePlaymode) throw new InvalidOperationException("Leave play mode first.");
            if (!IsPrefabPath(source)) throw new ArgumentException("Select a .prefab file below Assets.");
            var prefab = AssetDatabase.LoadAssetAtPath<GameObject>(source);
            if (prefab == null) throw new ArgumentException("There is no prefab at " + source);

            var result = new Result();
            var descriptors = prefab.GetComponentsInChildren<VRCAvatarDescriptor>(true);
            if (descriptors.Length > 1) throw new InvalidOperationException("The prefab holds more than one avatar.");
            var descriptor = descriptors.Length == 1 ? descriptors[0] : null;
            if (descriptor == null) result.Notes.Add("No avatar descriptor was found, so only materials were checked.");

            var missingScripts = CountMissingScripts(prefab);
            if (missingScripts > 0) result.Notes.Add($"{missingScripts} missing script(s) were kept as they are. The SDK will not upload until their plugin is installed or you have replaced them.");

            var expressions = descriptor == null ? null : Expressions.Recover(descriptor, result.Notes);
            var visemes = descriptor == null ? null : FindVisemeMesh(descriptor, result.Notes);
            var materials = RebuildMaterials(prefab, result.Notes);
            if (expressions == null && visemes == null && materials.Count == 0) return result;

            var name = Path.GetFileNameWithoutExtension(source);
            var parent = Path.GetDirectoryName(source).Replace('\\', '/');
            var folderId = AssetDatabase.CreateFolder(parent, name + " Repaired");
            if (string.IsNullOrEmpty(folderId)) throw new IOException("Could not create a repair folder in " + parent);
            var folder = AssetDatabase.GUIDToAssetPath(folderId);
            if (string.IsNullOrEmpty(folder)) throw new IOException("Unity could not locate the new repair folder.");
            try
            {
                var target = $"{folder}/{name} Repaired.prefab";
                if (!AssetDatabase.CopyAsset(source, target)) throw new IOException("Could not copy the prefab to " + target);
                expressions?.Save(folder);
                var number = 0;
                foreach (var pair in materials) Create(pair.Value, $"{folder}/{FileName(pair.Key.name, "Material")} {++number}.mat");
                Link(target, expressions, visemes != null, materials, result.Notes);
                result.Prefab = target;
                return result;
            }
            catch
            {
                AssetDatabase.DeleteAsset(folder);
                throw;
            }
        }

        static int CountMissingScripts(GameObject root) =>
            root.GetComponentsInChildren<Transform>(true).Sum(part => GameObjectUtility.GetMonoBehavioursWithMissingScriptCount(part.gameObject));

        static void Create(Object asset, string path)
        {
            AssetDatabase.CreateAsset(asset, path);
            if (!AssetDatabase.Contains(asset)) throw new IOException("Could not create " + path);
        }

        static string FileName(string wanted, string otherwise)
        {
            var clean = new string((wanted ?? "").Select(c => char.IsControl(c) || "/\\:*?\"<>|".IndexOf(c) >= 0 ? '_' : c).ToArray()).Trim(' ', '.');
            if (clean.Length == 0) return otherwise;
            return clean.Length > 60 ? clean.Substring(0, 60).Trim() : clean;
        }

        // ── Pointing the copy at the new assets ──

        // The copy is first changed as text, which leaves everything else, including missing scripts, exactly as it was.
        // What lives in a base or nested prefab has no lines of its own there and is set through Unity instead.
        static void Link(string target, Expressions expressions, bool visemes, Dictionary<Material, Material> materials, List<string> notes)
        {
            EditText(target, expressions, visemes, materials);

            var saved = AssetDatabase.LoadAssetAtPath<GameObject>(target);
            if (saved == null) throw new IOException("Unity could not read the copy.");
            if (IsLinked(saved, expressions, visemes, materials)) return;

            if (CountMissingScripts(saved) > 0)
            {
                // Unity refuses to save a prefab with missing scripts.
                if (!IsLinked(saved, expressions, visemes, null))
                    throw new InvalidOperationException("The avatar settings live in a base or nested prefab, and missing scripts stop Unity from saving a change here. Repair the prefab that holds the avatar descriptor.");
                notes.Add("Some rebuilt materials could not be assigned, because they come from a base or nested prefab or a model and missing scripts stop Unity from saving. Assign them by hand from the new folder.");
                return;
            }

            var contents = PrefabUtility.LoadPrefabContents(target);
            try
            {
                var descriptor = contents.GetComponentInChildren<VRCAvatarDescriptor>(true);
                if (descriptor != null)
                {
                    if (expressions != null)
                    {
                        descriptor.customExpressions = true;
                        descriptor.expressionsMenu = expressions.Menu;
                        descriptor.expressionParameters = expressions.Parameters;
                    }
                    if (visemes && descriptor.VisemeSkinnedMesh == null) descriptor.VisemeSkinnedMesh = FindVisemeMesh(descriptor, null);
                    PrefabUtility.RecordPrefabInstancePropertyModifications(descriptor);
                }
                foreach (var renderer in MeshRenderers(contents))
                {
                    var slots = renderer.sharedMaterials;
                    var changed = false;
                    for (var i = 0; i < slots.Length; i++)
                        if (slots[i] != null && materials.TryGetValue(slots[i], out var replacement)) { slots[i] = replacement; changed = true; }
                    if (!changed) continue;
                    renderer.sharedMaterials = slots;
                    PrefabUtility.RecordPrefabInstancePropertyModifications(renderer);
                }
                PrefabUtility.SaveAsPrefabAsset(contents, target, out var success);
                if (!success) throw new IOException("Unity could not save the repaired prefab.");
            }
            finally
            {
                PrefabUtility.UnloadPrefabContents(contents);
            }
        }

        static bool IsLinked(GameObject saved, Expressions expressions, bool visemes, Dictionary<Material, Material> materials)
        {
            var descriptor = saved.GetComponentInChildren<VRCAvatarDescriptor>(true);
            if (expressions != null && (descriptor == null || !descriptor.customExpressions
                || descriptor.expressionsMenu != expressions.Menu || descriptor.expressionParameters != expressions.Parameters)) return false;
            if (visemes && (descriptor == null || descriptor.VisemeSkinnedMesh == null)) return false;
            return materials == null || !MeshRenderers(saved).Any(renderer => renderer.sharedMaterials.Any(material => material != null && materials.ContainsKey(material)));
        }

        static void EditText(string target, Expressions expressions, bool visemes, Dictionary<Material, Material> materials)
        {
            var text = File.ReadAllText(target);
            if (!text.StartsWith("%YAML", StringComparison.Ordinal)) return;

            foreach (var pair in materials)
            {
                if (!AssetDatabase.TryGetGUIDAndLocalFileIdentifier(pair.Key, out var guid, out long id)) continue;
                var replacement = Reference(pair.Value);
                text = Regex.Replace(text, $@"\{{fileID:\s*{id},\s*guid:\s*{guid},\s*type:\s*\d+\}}", _ => replacement);
            }

            var saved = AssetDatabase.LoadAssetAtPath<GameObject>(target);
            var descriptor = saved == null ? null : saved.GetComponentInChildren<VRCAvatarDescriptor>(true);
            if (descriptor != null && AssetDatabase.TryGetGUIDAndLocalFileIdentifier(descriptor, out _, out long descriptorId))
            {
                var head = Regex.Match(text, $@"^--- !u!114 &{descriptorId}\r?$", RegexOptions.Multiline);
                if (head.Success)
                {
                    var end = text.IndexOf("\n--- ", head.Index + head.Length, StringComparison.Ordinal);
                    if (end < 0) end = text.Length;
                    var block = text.Substring(head.Index, end - head.Index);
                    if (expressions != null)
                    {
                        block = SetField(block, "customExpressions", "1");
                        block = SetField(block, "expressionsMenu", Reference(expressions.Menu));
                        block = SetField(block, "expressionParameters", Reference(expressions.Parameters));
                    }
                    var mesh = visemes ? FindVisemeMesh(descriptor, null) : null;
                    if (mesh != null && AssetDatabase.TryGetGUIDAndLocalFileIdentifier(mesh, out _, out long meshId)
                        && Regex.IsMatch(text, $@"^--- !u!137 &{meshId}\b", RegexOptions.Multiline))
                        block = SetField(block, "VisemeSkinnedMesh", $"{{fileID: {meshId.ToString(CultureInfo.InvariantCulture)}}}");
                    text = text.Substring(0, head.Index) + block + text.Substring(end);
                }
            }

            File.WriteAllText(target, text, new UTF8Encoding(false));
            AssetDatabase.ImportAsset(target, ImportAssetOptions.ForceSynchronousImport | ImportAssetOptions.ForceUpdate);
        }

        // Unity wraps long references onto a second line.
        static string SetField(string block, string field, string value) =>
            Regex.Replace(block, $@"^(  {field}:)[ \t]*(?:\{{[^}}]*\}}|\d+)", match => match.Groups[1].Value + " " + value, RegexOptions.Multiline);

        static string Reference(Object asset)
        {
            if (!AssetDatabase.TryGetGUIDAndLocalFileIdentifier(asset, out var guid, out long id)) throw new IOException("A new asset has no ID: " + asset.name);
            return $"{{fileID: {id.ToString(CultureInfo.InvariantCulture)}, guid: {guid}, type: 2}}";
        }

        // ── Mouth movement ──

        // A lost mesh link is only restored when exactly one mesh has every blend shape the avatar asks for.
        static SkinnedMeshRenderer FindVisemeMesh(VRCAvatarDescriptor descriptor, List<string> notes)
        {
            if (descriptor.VisemeSkinnedMesh != null) return null;
            string[] wanted;
            if (descriptor.lipSync == VRCAvatarDescriptor.LipSyncStyle.VisemeBlendShape) wanted = descriptor.VisemeBlendShapes;
            else if (descriptor.lipSync == VRCAvatarDescriptor.LipSyncStyle.JawFlapBlendShape) wanted = new[] { descriptor.MouthOpenBlendShapeName };
            else return null;

            var shapes = (wanted ?? new string[0]).Where(shape => !string.IsNullOrEmpty(shape) && shape != "-none-").Distinct().ToArray();
            var found = shapes.Length == 0 ? new SkinnedMeshRenderer[0] : descriptor.GetComponentsInChildren<SkinnedMeshRenderer>(true)
                .Where(renderer => renderer.sharedMesh != null && shapes.All(shape => renderer.sharedMesh.GetBlendShapeIndex(shape) >= 0)).ToArray();
            if (found.Length == 1)
            {
                notes?.Add($"Mouth movement was linked to \"{found[0].name}\" again, the only mesh with all its blend shapes.");
                return found[0];
            }
            notes?.Add($"The mouth movement mesh is missing and {found.Length} meshes fit its blend shapes, so it was not set.");
            return null;
        }

        // ── Materials whose shader is not there ──

        static IEnumerable<Renderer> MeshRenderers(GameObject root) =>
            root.GetComponentsInChildren<Renderer>(true).Where(renderer => renderer is SkinnedMeshRenderer || renderer is MeshRenderer);

        static Dictionary<Material, Material> RebuildMaterials(GameObject prefab, List<string> notes)
        {
            var broken = MeshRenderers(prefab).SelectMany(renderer => renderer.sharedMaterials)
                .Where(material => material != null && (material.shader == null || material.shader.name == "Hidden/InternalErrorShader"))
                .Distinct().ToList();
            var rebuilt = new Dictionary<Material, Material>();
            if (broken.Count == 0) return rebuilt;
            var standard = Shader.Find("Standard");

            foreach (var material in broken)
            {
                var saved = new Saved(material);
                // A generated shader may be gone while the named original is still installed.
                var original = string.IsNullOrEmpty(saved.OriginalShader) ? null : Shader.Find(saved.OriginalShader);
                if (original != null && original.isSupported && !original.name.StartsWith("Hidden/", StringComparison.Ordinal))
                {
                    var restored = Object.Instantiate(material);
                    restored.shader = original;
                    rebuilt.Add(material, restored);
                    notes.Add($"Material \"{material.name}\" was reconnected to the installed shader \"{original.name}\". Check its keywords and effects.");
                    continue;
                }
                if (standard == null) { notes.Add($"No replacement shader was found for \"{material.name}\"."); continue; }
                var main = saved.Picture("_MainTex", "_BaseMap", "_BaseColorMap");
                if (main.Texture == null) { notes.Add($"Material \"{material.name}\" has a missing shader and no main picture, so it was kept."); continue; }
                rebuilt.Add(material, Standard(standard, saved, main));
                notes.Add($"Material \"{material.name}\" has a missing shader. A plain Standard copy keeps its picture, tint, normal map and glow. Toon shading, outlines and two-sided faces are not kept.");
            }
            if (rebuilt.Count > 0) notes.Add("Animations that swap materials still point at the originals. Check PC and Quest separately. Standard is for PC only.");
            return rebuilt;
        }

        static Material Standard(Shader shader, Saved saved, (Texture Texture, Vector2 Scale, Vector2 Offset) main)
        {
            var material = new Material(shader) { mainTexture = main.Texture, mainTextureScale = main.Scale, mainTextureOffset = main.Offset };
            var tint = saved.Color("_Color", "_BaseColor") ?? Color.white;
            var alpha = tint.a;
            tint.a = 1;
            material.SetFloat("_Metallic", 0);
            material.SetFloat("_Glossiness", 0);

            var normal = saved.Picture("_BumpMap", "_NormalMap").Texture;
            var height = saved.Number("_BumpScale", "_NormalMapScale") ?? 1;
            if (normal != null && height != 0)
            {
                material.SetTexture("_BumpMap", normal);
                material.SetFloat("_BumpScale", height);
                material.EnableKeyword("_NORMALMAP");
            }

            // Old settings stay in materials, so a glow needs its own picture, a colour and no switch that is off.
            var glow = saved.Picture("_EmissionMap").Texture;
            var glowColor = saved.Color("_EmissionColor");
            if (glow != null && glowColor.HasValue && glowColor.Value.maxColorComponent > 0 && saved.Number("_UseEmission", "_EnableEmission") != 0)
            {
                material.SetTexture("_EmissionMap", glow);
                material.SetColor("_EmissionColor", glowColor.Value);
                material.EnableKeyword("_EMISSION");
                material.globalIlluminationFlags = MaterialGlobalIlluminationFlags.None;
            }

            if (saved.RenderType == "Transparent")
            {
                tint.a = alpha;
                material.SetFloat("_Mode", 2);
                material.SetInt("_SrcBlend", (int)UnityEngine.Rendering.BlendMode.SrcAlpha);
                material.SetInt("_DstBlend", (int)UnityEngine.Rendering.BlendMode.OneMinusSrcAlpha);
                material.SetInt("_ZWrite", 0);
                material.EnableKeyword("_ALPHABLEND_ON");
                material.SetOverrideTag("RenderType", "Transparent");
                material.renderQueue = 3000;
            }
            else if (saved.RenderType == "TransparentCutout" || saved.Queue >= 2450 && saved.Queue < 3000)
            {
                var cut = saved.Number("_Cutoff") ?? 0.5f;
                material.SetFloat("_Mode", 1);
                material.SetFloat("_Cutoff", cut > 0 && cut < 1 ? cut : 0.5f);
                material.EnableKeyword("_ALPHATEST_ON");
                material.SetOverrideTag("RenderType", "TransparentCutout");
                material.renderQueue = 2450;
            }
            material.color = tint;
            return material;
        }

        // What a material still holds from its own shader. The usual getters only answer for the shader it has now.
        sealed class Saved
        {
            readonly SerializedObject data;
            public readonly string RenderType;
            public readonly string OriginalShader;
            public readonly int Queue;

            public Saved(Material material)
            {
                data = new SerializedObject(material);
                RenderType = Find("stringTagMap", "RenderType")?.stringValue;
                OriginalShader = Find("stringTagMap", "OriginalShader")?.stringValue;
                Queue = data.FindProperty("m_CustomRenderQueue")?.intValue ?? -1;
            }

            SerializedProperty Find(string list, params string[] names)
            {
                var entries = data.FindProperty(list);
                if (entries == null) return null;
                foreach (var name in names)
                    for (var i = 0; i < entries.arraySize; i++)
                    {
                        var entry = entries.GetArrayElementAtIndex(i);
                        if (entry.FindPropertyRelative("first")?.stringValue == name) return entry.FindPropertyRelative("second");
                    }
                return null;
            }

            public float? Number(params string[] names)
            {
                var found = Find("m_SavedProperties.m_Floats", names);
                if (found != null) return found.floatValue;
                return Find("m_SavedProperties.m_Ints", names)?.intValue;
            }

            public Color? Color(params string[] names) => Find("m_SavedProperties.m_Colors", names)?.colorValue;

            public (Texture Texture, Vector2 Scale, Vector2 Offset) Picture(params string[] names)
            {
                foreach (var name in names)
                {
                    var found = Find("m_SavedProperties.m_TexEnvs", name);
                    if (found?.FindPropertyRelative("m_Texture").objectReferenceValue is Texture texture)
                        return (texture, found.FindPropertyRelative("m_Scale").vector2Value, found.FindPropertyRelative("m_Offset").vector2Value);
                }
                return (null, Vector2.one, Vector2.zero);
            }
        }

        // ── Menu and parameters ──

        // How the avatar's animators and sensors use each parameter.
        sealed class Usage
        {
            public readonly Dictionary<string, AnimatorControllerParameter> Declared = new Dictionary<string, AnimatorControllerParameter>();
            public readonly List<string> Order = new List<string>();
            readonly HashSet<string> used = new HashSet<string>();
            readonly HashSet<AnimatorStateMachine> machines = new HashSet<AnimatorStateMachine>();
            readonly HashSet<BlendTree> trees = new HashSet<BlendTree>();
            readonly HashSet<string> internalNames = new HashSet<string>();
            readonly Dictionary<string, SortedSet<int>> values = new Dictionary<string, SortedSet<int>>();
            readonly List<string> bonePrefixes = new List<string>();

            public Usage(VRCAvatarDescriptor descriptor, List<string> notes)
            {
                var layers = !descriptor.customizeAnimationLayers ? Enumerable.Empty<VRCAvatarDescriptor.CustomAnimLayer>()
                    : (descriptor.baseAnimationLayers ?? new VRCAvatarDescriptor.CustomAnimLayer[0])
                        .Concat(descriptor.specialAnimationLayers ?? new VRCAvatarDescriptor.CustomAnimLayer[0]);
                var hasFx = false;
                // FX goes first, so its declarations win.
                foreach (var layer in layers.Where(layer => !layer.isDefault).OrderBy(layer => layer.type == VRCAvatarDescriptor.AnimLayerType.FX ? 0 : 1))
                {
                    var runtime = layer.animatorController;
                    var controller = (runtime is AnimatorOverrideController replaced ? replaced.runtimeAnimatorController : runtime) as AnimatorController;
                    if (controller == null) { notes.Add($"The {layer.type} controller is missing. It cannot be recovered from the prefab."); continue; }
                    hasFx |= layer.type == VRCAvatarDescriptor.AnimLayerType.FX;
                    Read(controller);
                    // A curve on the animator itself means the animation sets the parameter.
                    foreach (var clip in runtime.animationClips.Where(clip => clip != null).Distinct())
                        foreach (var binding in AnimationUtility.GetCurveBindings(clip))
                            if (binding.type == typeof(Animator) && binding.path.Length == 0) internalNames.Add(binding.propertyName);
                }
                if (!hasFx) notes.Add("The avatar has no FX controller of its own that could be read.");

                foreach (var script in descriptor.GetComponentsInChildren<MonoBehaviour>(true))
                {
                    if (script == null) continue;
                    var type = script.GetType().Name;
                    if (type != "VRCContactReceiver" && type != "VRCPhysBone") continue;
                    var name = new SerializedObject(script).FindProperty("parameter")?.stringValue;
                    if (string.IsNullOrEmpty(name)) continue;
                    if (type == "VRCPhysBone") bonePrefixes.Add(name + "_");
                    else internalNames.Add(name);
                }
            }

            void Read(AnimatorController controller)
            {
                foreach (var parameter in controller.parameters)
                    if (!string.IsNullOrEmpty(parameter.name) && !Declared.ContainsKey(parameter.name))
                    {
                        Declared.Add(parameter.name, parameter);
                        Order.Add(parameter.name);
                    }
                var layers = controller.layers;
                foreach (var layer in layers)
                {
                    if (layer.syncedLayerIndex < 0) Read(layer.stateMachine);
                    else if (layer.syncedLayerIndex < layers.Length) ReadSynced(layer, layers[layer.syncedLayerIndex].stateMachine, new HashSet<AnimatorStateMachine>());
                }
            }

            void Read(AnimatorStateMachine machine)
            {
                if (machine == null || !machines.Add(machine)) return;
                Read(machine.behaviours);
                Read(machine.anyStateTransitions);
                Read(machine.entryTransitions);
                foreach (var child in machine.stateMachines)
                {
                    if (child.stateMachine == null) continue;
                    Read(machine.GetStateMachineTransitions(child.stateMachine));
                    Read(child.stateMachine);
                }
                foreach (var child in machine.states)
                {
                    var state = child.state;
                    if (state == null) continue;
                    Read(state.behaviours);
                    Read(state.transitions);
                    Read(state.motion);
                    if (state.timeParameterActive) used.Add(state.timeParameter);
                }
            }

            void ReadSynced(AnimatorControllerLayer layer, AnimatorStateMachine machine, HashSet<AnimatorStateMachine> seen)
            {
                if (machine == null || !seen.Add(machine)) return;
                foreach (var child in machine.states)
                {
                    if (child.state == null) continue;
                    Read(layer.GetOverrideBehaviours(child.state));
                    Read(layer.GetOverrideMotion(child.state));
                }
                foreach (var child in machine.stateMachines) ReadSynced(layer, child.stateMachine, seen);
            }

            void Read(StateMachineBehaviour[] behaviours)
            {
                foreach (var driver in (behaviours ?? new StateMachineBehaviour[0]).OfType<VRC_AvatarParameterDriver>())
                    foreach (var entry in driver.parameters)
                        if (!string.IsNullOrEmpty(entry.name)) internalNames.Add(entry.name);
            }

            void Read(IEnumerable<AnimatorTransitionBase> transitions)
            {
                foreach (var transition in transitions)
                {
                    if (transition == null || transition.mute) continue;
                    foreach (var condition in transition.conditions)
                    {
                        used.Add(condition.parameter);
                        var value = condition.threshold;
                        if (condition.mode == AnimatorConditionMode.Greater) value = Mathf.Floor(value) + 1;
                        else if (condition.mode == AnimatorConditionMode.Less) value = Mathf.Ceil(value) - 1;
                        else if (condition.mode != AnimatorConditionMode.Equals && condition.mode != AnimatorConditionMode.NotEqual) continue;
                        if (value < 1 || value > 255 || value != Mathf.Round(value)) continue;
                        if (!values.TryGetValue(condition.parameter, out var set)) values.Add(condition.parameter, set = new SortedSet<int>());
                        set.Add((int)value);
                    }
                }
            }

            void Read(Motion motion)
            {
                if (!(motion is BlendTree tree) || !trees.Add(tree)) return;
                var direct = tree.blendType == BlendTreeType.Direct;
                if (!direct)
                {
                    used.Add(tree.blendParameter);
                    if (tree.blendType != BlendTreeType.Simple1D) used.Add(tree.blendParameterY);
                }
                foreach (var child in tree.children)
                {
                    // A weight that starts at 1 is a fixed helper, not something to switch.
                    if (direct && Declared.TryGetValue(child.directBlendParameter ?? "", out var weight) && weight.defaultFloat < 1) used.Add(weight.name);
                    Read(child.motion);
                }
            }

            public bool Uses(string name) => used.Contains(name);

            /// <summary>Set by the avatar or the game rather than by its wearer.</summary>
            public bool IsInput(string name) => BuiltIn.Contains(name) || internalNames.Contains(name)
                || bonePrefixes.Any(prefix => name.StartsWith(prefix, StringComparison.Ordinal)
                    && Regex.IsMatch(name.Substring(prefix.Length), "^(IsGrabbed|IsPosed|Angle|Stretch|Squish)$"));

            public IEnumerable<int> Values(string name) => values.TryGetValue(name, out var set) ? set : Enumerable.Empty<int>();

            public float Initial(string name, Kind kind)
            {
                if (!Declared.TryGetValue(name, out var parameter)) return 0;
                var value = parameter.type == AnimatorControllerParameterType.Bool ? (parameter.defaultBool ? 1 : 0)
                    : parameter.type == AnimatorControllerParameterType.Int ? parameter.defaultInt : parameter.defaultFloat;
                if (float.IsNaN(value)) return 0;
                if (kind == Kind.Bool) return value > 0.5f ? 1 : 0;
                return kind == Kind.Int ? Mathf.Clamp(Mathf.Round(value), 0, 255) : Mathf.Clamp(value, -1, 1);
            }
        }

        // How the menus that are still there use one parameter.
        sealed class Asked
        {
            public bool Puppet;
            public readonly List<float> Values = new List<float>();
        }

        sealed class Expressions
        {
            public VRCExpressionsMenu Menu;
            public VRCExpressionParameters Parameters;

            readonly Dictionary<VRCExpressionsMenu, VRCExpressionsMenu> copies = new Dictionary<VRCExpressionsMenu, VRCExpressionsMenu>();
            readonly List<VRCExpressionsMenu> menus = new List<VRCExpressionsMenu>();
            readonly List<Control> lost = new List<Control>();
            readonly Dictionary<string, Asked> asked = new Dictionary<string, Asked>();
            readonly List<string> askedOrder = new List<string>();

            /// <summary>New menu and parameters in memory, or null when nothing is wrong with them.</summary>
            public static Expressions Recover(VRCAvatarDescriptor descriptor, List<string> notes)
            {
                var menu = descriptor.expressionsMenu;
                var declared = descriptor.expressionParameters;
                if (!descriptor.customExpressions && (menu != null || declared != null))
                {
                    notes.Add("Custom expressions are switched off on the avatar, so its menu and parameters were left as they are.");
                    return null;
                }

                var made = new Expressions();
                if (menu != null) made.Menu = made.Copy(menu);
                var parameters = declared == null ? ScriptableObject.CreateInstance<VRCExpressionParameters>() : Object.Instantiate(declared);
                var list = declared == null ? new List<Declaration>() : (parameters.parameters ?? new Declaration[0]).ToList();
                var names = new HashSet<string>(list.Where(entry => entry != null).Select(entry => entry.name));
                var usage = new Usage(descriptor, notes);
                var cost = declared == null ? 0 : declared.CalcTotalCost();
                var added = 0;

                void Declare(string name, Kind kind)
                {
                    if (!names.Add(name)) return;
                    var price = kind == Kind.Bool ? 1 : 8;
                    var synced = cost + price <= VRCExpressionParameters.MAX_PARAMETER_COST;
                    if (synced) cost += price;
                    else notes.Add($"\"{name}\" does not fit in the sync limit and was added as local only.");
                    list.Add(new Declaration { name = name, valueType = kind, defaultValue = usage.Initial(name, kind), saved = false, networkSynced = synced });
                    added++;
                }

                // What a menu that survived asks for has to be declared.
                foreach (var name in made.askedOrder)
                {
                    if (names.Contains(name) || BuiltIn.Contains(name)) continue;
                    Declare(name, TypeFor(made.asked[name], usage.Declared.TryGetValue(name, out var known) ? known : null));
                    if (known == null) notes.Add($"\"{name}\" was declared from the menu alone; no controller has it.");
                }

                // New menu items are only needed where a menu or one of its pages is gone.
                var items = new List<(string[] Path, Control Control)>();
                if (menu == null || made.lost.Count > 0)
                {
                    // Surviving declarations decide what there is. Without them the controllers do.
                    var candidates = declared != null
                        ? list.Where(entry => entry != null && !string.IsNullOrEmpty(entry.name)).Select(entry => (entry.name, entry.valueType)).ToList()
                        : usage.Order.Where(name => !Reserved.Contains(name)).Select(name => (name, usage.Declared[name]))
                            .Where(pair => pair.Item2.type != AnimatorControllerParameterType.Trigger)
                            .Select(pair => (pair.name, pair.Item2.type == AnimatorControllerParameterType.Bool ? Kind.Bool
                                : pair.Item2.type == AnimatorControllerParameterType.Int ? Kind.Int : Kind.Float)).ToList();

                    foreach (var (name, kind) in candidates)
                    {
                        if (made.asked.ContainsKey(name) || usage.IsInput(name) || !usage.Declared.ContainsKey(name) || !usage.Uses(name)) continue;
                        var path = name.Split(new[] { '/' }, StringSplitOptions.RemoveEmptyEntries);
                        if (path.Length == 0) continue;
                        var folders = path.Take(path.Length - 1).ToArray();
                        var label = path[path.Length - 1];
                        var before = items.Count;
                        if (kind == Kind.Bool) items.Add((folders, Toggle(label, name, 1)));
                        else if (kind == Kind.Float) items.Add((folders, Slider(label, name)));
                        else foreach (var value in usage.Values(name)) items.Add((folders, Toggle($"{label} {value}", name, value)));
                        if (items.Count > before) Declare(name, kind);
                        else notes.Add($"\"{name}\" got no menu item: the controllers do not show which numbers it takes.");
                    }
                }

                var filled = false;
                if (items.Count > 0)
                {
                    if (menu == null) made.Menu = made.Build(items, 0);
                    else
                    {
                        made.lost[0].subMenu = made.Build(items, 0);
                        filled = true;
                        notes.Add($"The lost page \"{made.lost[0].name}\" now holds the recovered items. They may not be the ones it had.");
                    }
                }
                var stillLost = made.lost.Count - (filled ? 1 : 0);
                if (stillLost > 0) notes.Add($"{stillLost} submenu link(s) are still empty, because nothing says what they held.");

                var hasContent = menu != null || declared != null || items.Count > 0;
                var changed = hasContent && (menu == null || declared == null || added > 0 || filled);
                if (!changed)
                {
                    if (menu == null && declared == null) notes.Add("Nothing to rebuild a menu or parameters from was found.");
                    return null;
                }

                if (made.Menu == null) made.Menu = made.Page(new List<Control>());
                made.Parameters = parameters;
                parameters.parameters = list.ToArray();

                if (menu == null) notes.Add($"The menu was rebuilt with {items.Count} item(s). Names come from parameter names; old icons, order and button behaviour are not known.");
                if (declared == null) notes.Add($"Parameters were rebuilt: {added} declared, none of them saved between worlds.");
                else if (added > 0) notes.Add($"{added} missing parameter declaration(s) were added. The others are unchanged.");
                return made;
            }

            static Kind TypeFor(Asked use, AnimatorControllerParameter known)
            {
                if (known != null && known.type == AnimatorControllerParameterType.Bool) return Kind.Bool;
                if (known != null && known.type == AnimatorControllerParameterType.Int) return Kind.Int;
                if (use.Puppet || use.Values.Any(value => value != Mathf.Round(value) || value < 0 || value > 255)) return Kind.Float;
                return use.Values.All(value => value == 1) ? Kind.Bool : Kind.Int;
            }

            // Copies the whole tree of pages. Pages can link back to each other.
            VRCExpressionsMenu Copy(VRCExpressionsMenu original)
            {
                if (copies.TryGetValue(original, out var copy)) return copy;
                copy = Object.Instantiate(original);
                copies.Add(original, copy);
                menus.Add(copy);
                foreach (var control in copy.controls ?? new List<Control>())
                {
                    if (control == null) continue;
                    if (!string.IsNullOrEmpty(control.parameter?.name)) Ask(control.parameter.name).Values.Add(control.value);
                    foreach (var sub in control.subParameters ?? new Control.Parameter[0])
                        if (!string.IsNullOrEmpty(sub?.name)) Ask(sub.name).Puppet = true;
                    if (control.subMenu != null) control.subMenu = Copy(control.subMenu);
                    else if (control.type == Control.ControlType.SubMenu) lost.Add(control);
                }
                return copy;
            }

            Asked Ask(string name)
            {
                if (asked.TryGetValue(name, out var use)) return use;
                askedOrder.Add(name);
                asked.Add(name, use = new Asked());
                return use;
            }

            VRCExpressionsMenu Build(List<(string[] Path, Control Control)> items, int depth)
            {
                var controls = new List<Control>();
                foreach (var group in items.GroupBy(item => item.Path.Length > depth ? item.Path[depth] : null))
                {
                    if (group.Key == null) controls.AddRange(group.Select(item => item.Control));
                    else controls.Add(SubMenu(group.Key, Build(group.ToList(), depth + 1)));
                }
                return Page(controls);
            }

            VRCExpressionsMenu Page(List<Control> controls)
            {
                var page = ScriptableObject.CreateInstance<VRCExpressionsMenu>();
                menus.Add(page);
                const int most = 8;
                if (controls.Count <= most) page.controls = controls;
                else
                {
                    page.controls = controls.GetRange(0, most - 1);
                    page.controls.Add(SubMenu("More", Page(controls.GetRange(most - 1, controls.Count - most + 1))));
                }
                return page;
            }

            static Control Make(string name, Control.ControlType type) => new Control
            {
                name = name,
                type = type,
                value = 1,
                parameter = new Control.Parameter { name = "" },
                subParameters = new Control.Parameter[0],
                labels = new Control.Label[0],
            };

            static Control Toggle(string name, string parameter, int value)
            {
                var control = Make(name, Control.ControlType.Toggle);
                control.parameter.name = parameter;
                control.value = value;
                return control;
            }

            static Control Slider(string name, string parameter)
            {
                var control = Make(name, Control.ControlType.RadialPuppet);
                control.subParameters = new[] { new Control.Parameter { name = parameter } };
                return control;
            }

            static Control SubMenu(string name, VRCExpressionsMenu page)
            {
                var control = Make(name, Control.ControlType.SubMenu);
                control.subMenu = page;
                return control;
            }

            public void Save(string folder)
            {
                Create(Parameters, $"{folder}/Parameters.asset");
                Create(Menu, $"{folder}/Menu.asset");
                var number = 1;
                foreach (var page in menus.Where(page => page != Menu)) Create(page, $"{folder}/Menu {++number}.asset");
                // Pages link to each other, so they are written once more now that all of them are files.
                foreach (var asset in menus.Cast<Object>().Append(Parameters))
                {
                    EditorUtility.SetDirty(asset);
                    AssetDatabase.SaveAssetIfDirty(asset);
                }
            }
        }
    }
}
