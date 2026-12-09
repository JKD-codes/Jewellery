// Copies the MediaPipe WASM runtime into public/mediapipe so it is served by
// Vite in development and shipped with the build (Vercel included). Keeping it
// self-hosted guarantees the runtime matches the installed JS package.
import { copyFileSync, existsSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const from = join(root, 'node_modules', '@mediapipe', 'tasks-vision', 'wasm');
const to = join(root, 'public', 'mediapipe');
const files = ['vision_wasm_internal.js', 'vision_wasm_internal.wasm'];

if (!existsSync(from)) {
  console.error('[copy-mediapipe] @mediapipe/tasks-vision is not installed. Run npm install first.');
  process.exit(1);
}
mkdirSync(to, { recursive: true });
for (const f of files) copyFileSync(join(from, f), join(to, f));
console.log(`[copy-mediapipe] copied ${files.length} files to public/mediapipe`);
