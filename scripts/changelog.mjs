// Parses CHANGELOG.md ("## [x.y.z] — date" sections) into release notes.

/** @returns {{ version: string, date: string, body: string }[]} newest first, as in the file */
export function parseChangelog(text) {
  const sections = [];
  const re = /^## \[(\d+\.\d+\.\d+)\](?:\s*[—-]\s*(\S+))?\s*$/gm;
  const heads = [...text.matchAll(re)];
  heads.forEach((m, i) => {
    const start = m.index + m[0].length;
    const end = i + 1 < heads.length ? heads[i + 1].index : text.length;
    sections.push({ version: m[1], date: m[2] ?? '', body: text.slice(start, end).trim() });
  });
  return sections;
}
