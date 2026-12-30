/** The number Unity gives a class inside a DLL: the first four bytes of this hash. */
export const classId = (name) => String(new Bun.CryptoHasher('md4').update(`s\0\0\0${name}`).digest().readInt32LE(0));

/** A name as it was before Unity put quotes around it. */
export function unquote(value = '') {
  const text = value.trim();
  if (text.length > 1 && text.startsWith("'") && text.endsWith("'")) return text.slice(1, -1).replaceAll("''", "'");
  if (text.length < 2 || !text.startsWith('"') || !text.endsWith('"')) return text;
  try {
    return JSON.parse(text.replace(/\\(x([0-9a-fA-F]{2})|\\)/g, (all, _, hex) => (hex ? `\\u00${hex}` : all)));
  } catch {
    return text.slice(1, -1);
  }
}
