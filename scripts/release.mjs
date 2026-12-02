// Creates GitHub releases (and their tags) from CHANGELOG.md. Run by .github/workflows/release.yml.
//
//   node scripts/release.mjs            release the version in package.json, if not released yet
//   node scripts/release.mjs --backfill also release the historical versions listed below
//
// Needs GITHUB_TOKEN (contents: write), GITHUB_REPOSITORY and GITHUB_SHA (set by Actions).

import { readFileSync } from 'node:fs';
import { parseChangelog } from './changelog.mjs';

/** Versions assigned retroactively (see CHANGELOG.md) → the commit each one shipped in. */
const RELEASED_AT = {
  '0.1.0': 'c9528723ec9eefaac696c875ac74d5f18e4dae4b',
  '0.2.0': 'bac09036a3db97f98cd34d6cef9670a6bb1da605',
  '0.2.1': '5139bb8bbfab95b5f499e811020e0a24b64ad452',
  '0.3.0': '742474ab5b00095c7ecc8dd64407e7f1b3145aa3',
  '0.4.0': 'e32f545b228ad38f8fb3ca12b12049cb0f810920',
  '0.5.0': '39018872da720038581225b053c2157a14a18874',
  '0.5.1': '52222bdd480c13dbb9f2904ff10f4921721b0891',
  '0.5.2': '396ed38ae042b358f19d98234cc1c15edca83b7b',
  '0.5.3': '7ec5c51d2206884212b04539ad1a95a2566e2b31',
};

const { GITHUB_TOKEN, GITHUB_REPOSITORY, GITHUB_SHA } = process.env;
if (!GITHUB_TOKEN || !GITHUB_REPOSITORY || !GITHUB_SHA) {
  console.error('GITHUB_TOKEN, GITHUB_REPOSITORY and GITHUB_SHA are required (run in GitHub Actions).');
  process.exit(2);
}
const API = `https://api.github.com/repos/${GITHUB_REPOSITORY}`;
const headers = { Authorization: `Bearer ${GITHUB_TOKEN}`, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' };

const current = JSON.parse(readFileSync('package.json', 'utf8')).version;
const notes = new Map(parseChangelog(readFileSync('CHANGELOG.md', 'utf8')).map((s) => [s.version, s]));

const cmp = (a, b) => {
  const pa = a.split('.').map(Number),
    pb = b.split('.').map(Number);
  return pa[0] - pb[0] || pa[1] - pb[1] || pa[2] - pb[2];
};

const wanted = new Set([current]);
if (process.argv.includes('--backfill')) Object.keys(RELEASED_AT).forEach((v) => wanted.add(v));
const versions = [...wanted].sort(cmp); // oldest first, so the newest ends up as "latest"

async function exists(tag) {
  const res = await fetch(`${API}/releases/tags/${tag}`, { headers });
  return res.ok;
}

let failed = false;
for (const v of versions) {
  const tag = `v${v}`;
  const section = notes.get(v);
  if (!section) {
    console.log(`${tag}: no CHANGELOG.md section — skipped`);
    if (v === current) failed = true;
    continue;
  }
  if (await exists(tag)) {
    console.log(`${tag}: already released`);
    continue;
  }
  const target = RELEASED_AT[v] ?? GITHUB_SHA;
  const res = await fetch(`${API}/releases`, {
    method: 'POST',
    headers: { ...headers, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      tag_name: tag,
      target_commitish: target,
      name: tag,
      body: section.body,
      prerelease: false,
      make_latest: v === versions[versions.length - 1] && v === current ? 'true' : 'false',
    }),
  });
  if (!res.ok) {
    console.error(`${tag}: ${res.status} ${await res.text()}`);
    failed = true;
    continue;
  }
  console.log(`${tag}: released at ${target.slice(0, 7)}`);
}
process.exit(failed ? 1 : 0);
