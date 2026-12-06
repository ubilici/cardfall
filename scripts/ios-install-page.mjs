#!/usr/bin/env node
// Builds the ad hoc install page of the iOS app (served by GitHub Pages under ios/):
//   node scripts/ios-install-page.mjs <dir> <site base URL>
// <dir> holds Cardfall.ipa and info.json ({ version, build, bundleId, commit, date }) from the iOS workflow's
// `ios-adhoc` artifact. Writes <dir>/manifest.plist (what iOS reads to install over the air) and <dir>/index.html.
// The ipa installs only on devices registered in the Apple developer account (ad hoc signing).
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const escapeXml = (s) =>
  String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' })[c]);

/** Base URL of the site, always ending in a slash. */
export function siteBase(url) {
  return url.endsWith('/') ? url : `${url}/`;
}

/** The over-the-air install manifest (itms-services) for the ipa at <base>ios/Cardfall.ipa. */
export function manifestXml(info, base) {
  const b = siteBase(base);
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>items</key>
  <array>
    <dict>
      <key>assets</key>
      <array>
        <dict>
          <key>kind</key><string>software-package</string>
          <key>url</key><string>${escapeXml(`${b}ios/Cardfall.ipa?b=${info.build}`)}</string>
        </dict>
        <dict>
          <key>kind</key><string>display-image</string>
          <key>url</key><string>${escapeXml(`${b}apple-touch-icon.png`)}</string>
        </dict>
        <dict>
          <key>kind</key><string>full-size-image</string>
          <key>url</key><string>${escapeXml(`${b}icon-512.png`)}</string>
        </dict>
      </array>
      <key>metadata</key>
      <dict>
        <key>bundle-identifier</key><string>${escapeXml(info.bundleId)}</string>
        <key>bundle-version</key><string>${escapeXml(info.version)}</string>
        <key>kind</key><string>software</string>
        <key>title</key><string>Cardfall</string>
      </dict>
    </dict>
  </array>
</dict>
</plist>
`;
}

/** The itms-services link that starts the install. */
export function installLink(info, base) {
  const manifest = `${siteBase(base)}ios/manifest.plist?b=${info.build}`;
  return `itms-services://?action=download-manifest&url=${encodeURIComponent(manifest)}`;
}

/** The install page (English, like the app). */
export function installHtml(info, base) {
  const link = escapeXml(installLink(info, base));
  const date = escapeXml(String(info.date ?? '').slice(0, 10));
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>Install Cardfall for iPhone</title>
<link rel="apple-touch-icon" href="../apple-touch-icon.png">
<style>
  :root { color-scheme: dark; }
  body { margin: 0; font: 17px/1.45 -apple-system, system-ui, sans-serif; background: #0d0b14; color: #ece8f5; }
  main { max-width: 32rem; margin: 0 auto; padding: 2.5rem 1.25rem 3rem; text-align: center; }
  img { width: 112px; height: 112px; border-radius: 26px; box-shadow: 0 8px 30px #0008; }
  h1 { font-size: 1.6rem; margin: 1rem 0 .25rem; }
  .meta { color: #a49cb8; margin: 0 0 1.75rem; }
  .install { display: inline-block; padding: .9rem 2.2rem; border-radius: 999px; background: #7c5cff; color: #fff;
    font-weight: 600; text-decoration: none; font-size: 1.1rem; }
  ol { text-align: left; color: #cfc8e0; padding-left: 1.3rem; margin: 2rem 0 0; }
  li { margin: .5rem 0; }
  .note { color: #8f88a3; font-size: .9rem; margin-top: 2rem; text-align: left; }
  a { color: #b9a6ff; }
</style>
</head>
<body>
<main>
  <img src="../icon-512.png" alt="Cardfall icon">
  <h1>Cardfall for iPhone</h1>
  <p class="meta">Version ${escapeXml(info.version)} (${escapeXml(info.build)})${date ? ` · ${date}` : ''}</p>
  <a class="install" href="${link}">Install</a>
  <ol>
    <li>Open this page in <b>Safari</b> on the iPhone and tap <b>Install</b>, then <b>Install</b> again.</li>
    <li>Go to the Home Screen: the icon shows the download, then the app opens normally.</li>
    <li>If iOS asks for <b>Developer Mode</b>: Settings → Privacy &amp; Security → Developer Mode → on, restart.</li>
  </ol>
  <p class="note">This build installs only on iPhones registered in the developer account (ad hoc). A newer
  build installs over this one and keeps the inventory. <a href="../">Web app</a></p>
</main>
</body>
</html>
`;
}

function main() {
  const [dir, base] = process.argv.slice(2);
  if (!dir || !base) {
    console.error('Usage: node scripts/ios-install-page.mjs <dir> <site base URL>');
    process.exit(2);
  }
  const info = JSON.parse(readFileSync(join(dir, 'info.json'), 'utf8'));
  writeFileSync(join(dir, 'manifest.plist'), manifestXml(info, base));
  writeFileSync(join(dir, 'index.html'), installHtml(info, base));
  console.log(`iOS install page: ${info.version} (${info.build}) at ${siteBase(base)}ios/`);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) main();
