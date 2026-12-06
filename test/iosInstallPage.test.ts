import { describe, expect, it } from 'vitest';
// @ts-expect-error plain ESM script without types
import { installHtml, installLink, manifestXml, siteBase } from '../scripts/ios-install-page.mjs';

const info = { version: '0.17.0', build: '50.1', bundleId: 'app.example.scanner', date: '2026-12-06T10:00:00Z' };
const base = 'https://example.github.io/cardfall';

describe('iOS ad hoc install page', () => {
  it('normalises the site base URL', () => {
    expect(siteBase(base)).toBe('https://example.github.io/cardfall/');
    expect(siteBase(`${base}/`)).toBe('https://example.github.io/cardfall/');
  });

  it('manifest points at the ipa and carries the bundle id and version', () => {
    const xml = manifestXml(info, base);
    expect(xml).toContain('<string>https://example.github.io/cardfall/ios/Cardfall.ipa?b=50.1</string>');
    expect(xml).toContain('<key>bundle-identifier</key><string>app.example.scanner</string>');
    expect(xml).toContain('<key>bundle-version</key><string>0.17.0</string>');
    expect(xml).toContain('<key>kind</key><string>software-package</string>');
  });

  it('escapes XML in values', () => {
    expect(manifestXml({ ...info, version: '1<2&3' }, base)).toContain('<string>1&lt;2&amp;3</string>');
  });

  it('install link is an itms-services URL to the manifest', () => {
    expect(installLink(info, base)).toBe(
      'itms-services://?action=download-manifest&url=' +
        encodeURIComponent('https://example.github.io/cardfall/ios/manifest.plist?b=50.1'),
    );
  });

  it('page shows the version and the install link', () => {
    const html = installHtml(info, base);
    expect(html).toContain('Version 0.17.0 (50.1) · 2026-12-06');
    expect(html).toContain('href="itms-services://?action=download-manifest&amp;url=');
  });
});
