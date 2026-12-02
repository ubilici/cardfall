import { defineConfig } from 'vite';
import basicSsl from '@vitejs/plugin-basic-ssl';
import { execSync } from 'node:child_process';

function version() {
  const pkg = process.env.npm_package_version ?? '0.0.0';
  try {
    return `${pkg}+${execSync('git rev-parse --short HEAD').toString().trim()}`;
  } catch {
    return pkg;
  }
}

// HTTPS=1 npm run dev → self-signed HTTPS on the LAN so a phone can open the camera.
export default defineConfig({
  base: './',
  plugins: process.env.HTTPS ? [basicSsl()] : [],
  define: { __APP_VERSION__: JSON.stringify(version()) },
  build: { target: 'es2020' },
});
