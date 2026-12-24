import { execFileSync } from 'node:child_process';
import { cp, mkdir, rm, stat } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// 公開用アセットだけを組み立てる。Blender原本・バックアップ・開発画面は送信しない。
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const output = path.resolve(root, '.cloudflare-dist');
if (path.dirname(output) !== root || path.basename(output) !== '.cloudflare-dist') throw new Error('出力先が不正です');
await rm(output, { recursive: true, force: true });
const tracked = execFileSync('git', ['ls-files', '-z', '--', 'project-chrome'], { cwd: root, encoding: 'utf8' }).split('\0').filter(Boolean);
// 新しい共有画面はcommit前のローカル検証でも使用する。
const files = new Set([...tracked, 'project-chrome/js/receipt-page.js']);
let count = 0;
for (const file of files) {
  if (file.startsWith('project-chrome/dev/') || !/\.(html|css|js|mjs|json|png|jpg|jpeg|svg|ico|glb|gltf|mp3|wav|ogg|woff2|wasm|task)$/i.test(file)) continue;
  const source = path.resolve(root, file);
  if (!source.startsWith(path.join(root, 'project-chrome') + path.sep)) throw new Error('配信範囲外です');
  const size = (await stat(source)).size;
  if (size > 25 * 1024 * 1024) throw new Error(`Cloudflareの単一ファイル制限を超えています: ${file}`);
  const target = path.join(output, 'public', file.slice('project-chrome/'.length));
  await mkdir(path.dirname(target), { recursive: true });
  await cp(source, target);
  count++;
}
console.log(`Cloudflare公開用ファイルを${count}件準備しました。`);
