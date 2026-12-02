import { describe, expect, it } from 'vitest';
import { detectDevice, gateFor } from '../src/ui/gate';

const nav = (userAgent: string, maxTouchPoints = 0) => ({ userAgent, maxTouchPoints }) as Navigator;

describe('detectDevice', () => {
  it('recognises phones, iPads and desktops', () => {
    expect(detectDevice(nav('Mozilla/5.0 (iPhone; CPU iPhone OS 26_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148', 5), true)).toBe('ios');
    expect(detectDevice(nav('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Version/26.0 Safari/605.1.15', 5), true)).toBe('ios');
    expect(detectDevice(nav('Mozilla/5.0 (Linux; Android 14; Pixel 8) Chrome/140.0 Mobile Safari/537.36', 5), true)).toBe('android');
    expect(detectDevice(nav('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Version/26.0 Safari/605.1.15'), false)).toBe('desktop');
    expect(detectDevice(nav('Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/140.0 Safari/537.36', 10), false)).toBe('desktop');
  });
});

describe('gateFor', () => {
  it('asks iPhone Safari to install, leaves the installed app and Android alone', () => {
    expect(gateFor('ios', false, '')).toBe('install');
    expect(gateFor('ios', true, '')).toBeNull();
    expect(gateFor('android', false, '')).toBeNull();
    expect(gateFor('ios', false, '?nogate')).toBeNull();
  });

  it('asks old installs (translucent status bar, top inset) to re-add the app, in portrait only', () => {
    expect(gateFor('ios', true, '', 62, true)).toBe('reinstall');
    expect(gateFor('ios', true, '', 0, true)).toBeNull();
    expect(gateFor('ios', true, '', 62, false)).toBeNull();
    expect(gateFor('android', true, '', 30, true)).toBeNull();
  });
});
