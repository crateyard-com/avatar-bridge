// The tree of objects over all prefabs of one avatar, in the order the editor shows them.
// Settings that depend on where they sit, like menus built from objects, need it.

import { unquote } from './text.js';

// The top object of every model has these numbers.
export const MODEL_ROOT = new Set(['-8679921383154817045', '919132149155446097', '100000', '400000']);
const list = value => Array.isArray(value) ? value : [];

/**
 * @param {{ guid, docs, via?: { guid, doc } }[]} visited the prefabs, the outermost first. via is the instance that placed one in another.
 * @returns {{ nodes: object[], nodeOf: (guid: string, id: string) => object | undefined }} a node is { name, active, parent, children }.
 *   nodeOf takes the number of an object or its transform.
 */
export function readTree(visited) {
  const byGuid = new Map(visited.map(file => [file.guid, file])), nodes = new Map(), outside = new Map(), edits = new Map();
  for (const { docs } of visited) for (const { type, data } of docs.values()) {
    if (type !== 1001) continue;
    for (const { target, propertyPath, value } of list(data.m_Modification?.m_Modifications)) {
      if (!target?.guid || (propertyPath !== 'm_IsActive' && propertyPath !== 'm_Name')) continue;
      const key = `${target.guid}:${target.fileID}`;
      // The outermost prefab comes first and has the last word.
      edits.set(key, { [propertyPath]: value, ...edits.get(key) });
    }
  }
  const make = (key, name, active) => {
    const edit = edits.get(key) ?? {};
    return { key, name: String(edit.m_Name ?? name ?? ''), active: Number(edit.m_IsActive ?? active ?? 1) !== 0, parent: null, children: [] };
  };
  for (const { guid, docs } of visited) for (const { id, type, data, stripped } of docs.values()) {
    if (type === 1 && !stripped) nodes.set(`${guid}:${id}`, make(`${guid}:${id}`, unquote(String(data.m_Name ?? '')), data.m_IsActive));
  }

  function nodeOf(guid, id, depth = 0) {
    const doc = byGuid.get(guid)?.docs.get(String(id));
    if (!doc || depth > 12) return;
    if (doc.stripped) {
      const from = doc.data.m_CorrespondingSourceObject;
      if (!from?.guid) return;
      if (byGuid.has(from.guid)) return nodeOf(from.guid, from.fileID, depth + 1);
      // Part of a model, whose own tree is not in any text file.
      const key = `${from.guid}:${MODEL_ROOT.has(from.fileID) ? '' : from.fileID}`;
      if (!outside.has(key)) outside.set(key, { ...make(`${from.guid}:${from.fileID}`), key, outside: true });
      return outside.get(key);
    }
    if (doc.type === 1) return nodes.get(`${guid}:${id}`);
    return nodes.get(`${guid}:${doc.data.m_GameObject?.fileID}`);
  }

  const places = new Map();
  for (const { guid, docs, via } of visited) for (const { type, data, stripped } of docs.values()) {
    if ((type !== 4 && type !== 224) || stripped) continue;
    const node = nodes.get(`${guid}:${data.m_GameObject?.fileID}`), father = data.m_Father?.fileID;
    if (!node) continue;
    list(data.m_Children).forEach(({ fileID }, at) => {
      const child = nodeOf(guid, fileID);
      if (child) places.set(child, at);
    });
    const parent = father && father !== '0' ? nodeOf(guid, father) : via && nodeOf(via.guid, via.doc.data.m_Modification?.m_TransformParent?.fileID);
    if (parent && parent !== node) { node.parent = parent; parent.children.push(node); }
  }
  for (const node of [...nodes.values(), ...outside.values()]) node.children.sort((a, b) => (places.get(a) ?? Infinity) - (places.get(b) ?? Infinity) || 0);

  const ordered = [], seen = new Set();
  const walk = node => {
    if (seen.has(node)) return;
    seen.add(node);
    ordered.push(node);
    node.children.forEach(walk);
  };
  for (const node of [...outside.values(), ...nodes.values()]) if (!node.parent) walk(node);
  return { nodes: ordered, nodeOf };
}

/** The object and everything it lies in, from the inside out. */
export function chainOf(node) {
  const chain = [];
  for (let at = node; at && !chain.includes(at); at = at.parent) chain.push(at);
  return chain;
}
