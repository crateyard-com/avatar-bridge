// Unity's package format is a gzipped tar. Stable IDs let Unity update the
// editor script on reimport. Never glob a project or include an SDK binary.
import { join } from 'node:path';

const root = join(import.meta.dir, '..');
const [script, license] = await Promise.all(['unity/Editor/AvatarBridgeRepair.cs', 'LICENSE'].map(path => Bun.file(join(root, path)).bytes()));
const files = {};
function add(id, path, meta, data) {
  files[`${id}/pathname`] = `Assets/AvatarBridge${path}`;
  files[`${id}/asset.meta`] = `fileFormatVersion: 2\nguid: ${id}\n${meta}\n  externalObjects: {}\n  userData:\n  assetBundleName:\n  assetBundleVariant:\n`;
  if (data) files[`${id}/asset`] = data;
}
const folder = 'folderAsset: yes\nDefaultImporter:';
add('be60b5224f014a8cba52c429b505c6b4', '', folder);
add('fa42b5679b114b1087ce7ea25a2ccdb3', '/Editor', folder);
add('848b9890a1f4494aa16d8e6603c5d1e3', '/Editor/AvatarBridgeRepair.cs', `MonoImporter:
  serializedVersion: 2
  defaultReferences: []
  executionOrder: 0
  icon: {instanceID: 0}`, script);
add('520597ff29b04413ac925cbe6830c242', '/LICENSE.txt', 'TextScriptImporter:', license);
const output = join(root, 'AvatarBridge.unitypackage');
await Bun.write(output, await new Bun.Archive(files, { compress: 'gzip' }).bytes());
console.log(output);
