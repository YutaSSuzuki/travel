import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react(), {
    name: 'offline-app-shell',
    apply: 'build',
    generateBundle(_options, bundle) {
      const hash = createHash('sha256').update(JSON.stringify(Object.keys(bundle).sort())).digest('hex').slice(0, 12);
      const source = readFileSync(new URL('./src/sw.js', import.meta.url), 'utf8').replace('tabi-shell-v1', `tabi-shell-${hash}`);
      this.emitFile({ type: 'asset', fileName: 'sw.js', source });
    },
  }],
});
