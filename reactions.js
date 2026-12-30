// Works out what "while this is on, change that" settings do for every choice in the menu.
// Settings can switch each other on and off and the last one in the tree wins, so the result is a plain table: these
// parameter values give these changes. The importer only has to write the table down.

import { chainOf } from './tree.js';

const MAX_STATES = 128;

const combine = (parameters, valuesOf) => parameters.reduce((rows, name) => rows.flatMap(row => valuesOf(name).map(value => ({ ...row, [name]: value }))), [{}]);

/**
 * @param {{ node, inverted: boolean, item: { parameter: string, value: number } | null, effects: { key: string, node?: object, action: object }[] }[]} parts in tree order.
 *   An effect with a node switches that object: action.state is "on" or "off".
 * @param {{ [parameter: string]: number }} defaults
 * @returns {{ reactions: { parameters: string[], states: { when: object, start: boolean, actions: object[] }[] }[], follows: { objects: object[], inverted: boolean, actions: object[] }[], limited: boolean }}
 *   follows are changes that go with objects no menu item here switches. An animation may still switch them.
 */
export function solveReactions(parts, defaults) {
  const values = new Map();
  for (const { item } of parts) if (item) values.set(item.parameter, new Set([0, ...values.get(item.parameter) ?? [], item.value]));
  const switches = Map.groupBy(parts.flatMap(part => part.effects.filter(({ node }) => node).map(({ node }) => ({ node, part }))), ({ node }) => node);

  // Which parameters decide whether a part is on.
  const needs = new Map();
  function needsOf(part, seen = new Set()) {
    if (needs.has(part)) return needs.get(part);
    if (seen.has(part)) return new Set();
    seen.add(part);
    const found = new Set(part.item ? [part.item.parameter] : []);
    for (const node of chainOf(part.node)) for (const { part: other } of switches.get(node) ?? []) for (const name of needsOf(other, seen)) found.add(name);
    if (seen.values().next().value === part) needs.set(part, found);
    return found;
  }

  function solve(choice) {
    let active = new Map(), result;
    const isOn = node => active.get(node) ?? node.active;
    // Each round lets one more setting react to another. Two that keep undoing each other stop here.
    for (let round = 0; round <= parts.length; round++) {
      result = new Map();
      for (const { node, inverted, item, effects } of parts) {
        const on = chainOf(node).every(isOn) && (!item || choice[item.parameter] === item.value);
        if (on !== inverted) for (const effect of effects) result.set(effect.key, effect);
      }
      const next = new Map([...result.values()].filter(({ node }) => node).map(({ node, action }) => [node, action.state === 'on']));
      const settled = next.size === active.size && [...next].every(([node, on]) => active.get(node) === on);
      active = next;
      if (settled) break;
    }
    return result;
  }

  const all = new Map(), groups = new Map();
  for (const part of parts) for (const effect of part.effects) {
    const known = all.get(effect.key) ?? { effect, names: new Set() };
    for (const name of needsOf(part)) known.names.add(name);
    all.set(effect.key, known);
  }
  for (const [key, { effect, names }] of all) {
    const parameters = [...names].sort(), id = JSON.stringify(parameters);
    if (!groups.has(id)) groups.set(id, { parameters, effects: [] });
    groups.get(id).effects.push({ ...effect, key });
  }

  const reactions = [];
  let limited = false;
  for (const { parameters, effects } of groups.values()) {
    if (parameters.reduce((count, name) => count * values.get(name).size, 1) > MAX_STATES) { limited = true; continue; }
    const states = combine(parameters, name => [...values.get(name)].sort((a, b) => a - b)).map(when => {
      const result = solve({ ...defaults, ...when });
      return {
        when, start: parameters.every(name => (defaults[name] ?? 0) === when[name]),
        actions: effects.map(({ key, node, action }) => result.get(key)?.action ?? (node ? { ...action, state: node.active ? 'on' : 'off' } : { ...action, original: true })),
      };
    });
    if (!states.some(({ start }) => start)) states[0].start = true;
    reactions.push({ parameters, states });
  }
  const follows = parts.filter(part => !part.item && !needsOf(part).size).map(({ node, inverted, effects }) => ({ objects: chainOf(node), inverted, actions: effects.map(({ action }) => action) }));
  return { reactions, follows, limited };
}
