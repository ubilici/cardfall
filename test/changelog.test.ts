import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
// @ts-expect-error plain JS module shared with the release workflow
import { parseChangelog } from '../scripts/changelog.mjs';

describe('CHANGELOG.md', () => {
  const sections = parseChangelog(readFileSync('CHANGELOG.md', 'utf8')) as { version: string; date: string; body: string }[];
  it('has a section for the current package.json version (the release workflow needs it)', () => {
    const version = JSON.parse(readFileSync('package.json', 'utf8')).version;
    const current = sections.find((s) => s.version === version);
    expect(current, `CHANGELOG.md needs "## [${version}]"`).toBeDefined();
    expect(current!.body.length).toBeGreaterThan(10);
  });
  it('parses every version, newest first, with its body only', () => {
    expect(sections[sections.length - 1].version).toBe('0.1.0');
    const v = sections.map((s) => s.version);
    expect(v).toEqual([...v].sort((a, b) => b.localeCompare(a, undefined, { numeric: true })));
    expect(sections.every((s) => !s.body.includes('## ['))).toBe(true);
  });
});
