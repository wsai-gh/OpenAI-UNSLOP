import { readdirSync, readFileSync, existsSync } from 'node:fs';
import { resolve, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import assert from 'node:assert/strict';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
function visit(dir) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (['node_modules', '.git', 'runs'].includes(entry.name)) continue;
    const file = join(dir, entry.name);
    if (entry.isDirectory()) visit(file);
    else if (/\.(m?js)$/.test(entry.name)) {
      const result = spawnSync(process.execPath, ['--check', file], { encoding: 'utf8' });
      assert.equal(result.status, 0, `${file}\n${result.stderr}`);
    } else if (entry.name.endsWith('.json')) JSON.parse(readFileSync(file, 'utf8'));
  }
}
visit(root);
const manifest = JSON.parse(readFileSync(join(root, 'extension/manifest.json'), 'utf8'));
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
assert.equal(manifest.version, pkg.version);
assert.equal(manifest.manifest_version, 3);
for (const relative of [manifest.background.service_worker, manifest.options_page, manifest.side_panel.default_path,
  ...Object.values(manifest.icons), ...manifest.content_scripts.flatMap((c) => c.js)]) {
  assert.ok(existsSync(join(root, 'extension', relative)), `Missing manifest file: ${relative}`);
}
console.log('JavaScript syntax, JSON and extension manifest checks passed.');
