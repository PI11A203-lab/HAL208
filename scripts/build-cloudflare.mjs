import { execFileSync } from 'node:child_process';
import { cp, mkdir, rm, stat, lstat, readFile, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkRepository, sensitivePath } from './check-secrets.mjs';

// 公開用アセットだけを組み立てる。Blender原本・バックアップ・開発画面は送信しない。
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const output = path.resolve(root, '.cloudflare-dist');
// 認証値や秘密ファイルを検出したら公開用ディレクトリーを作る前に停止する。
await checkRepository(root);
if (path.dirname(output) !== root || path.basename(output) !== '.cloudflare-dist') throw new Error('出力先が不正です');
await rm(output, { recursive: true, force: true });
const tracked = execFileSync('git', ['ls-files', '-z', '--', 'project-chrome'], { cwd: root, encoding: 'utf8' }).split('\0').filter(Boolean);
// 新しい共有画面はcommit前のローカル検証でも使用する。
const files = new Set([...tracked, 'project-chrome/js/receipt-page.js']);
let count = 0;
for (const file of files) {
  if (sensitivePath(file) || file.split('/').some(part => part.startsWith('.'))) continue;
  if (file.startsWith('project-chrome/dev/') || !/\.(html|css|js|mjs|json|png|jpg|jpeg|svg|ico|glb|gltf|mp3|wav|ogg|woff2|wasm|task)$/i.test(file)) continue;
  const source = path.resolve(root, file);
  if (!source.startsWith(path.join(root, 'project-chrome') + path.sep)) throw new Error('配信範囲外です');
  // リポジトリー外のファイルをsymlink経由でコピーしない。
  let entry = source;
  while (entry !== root) {
    if ((await lstat(entry)).isSymbolicLink()) throw new Error(`リンクは配信できません: ${file}`);
    entry = path.dirname(entry);
  }
  const size = (await stat(source)).size;
  if (size > 25 * 1024 * 1024) throw new Error(`Cloudflareの単一ファイル制限を超えています: ${file}`);
  const target = path.join(output, 'public', file.slice('project-chrome/'.length));
  await mkdir(path.dirname(target), { recursive: true });
  await cp(source, target);
  count++;
}
const index = await readFile(path.join(root, 'project-chrome', 'index.html'), 'utf8');
const importMap = index.match(/<script type="importmap">([\s\S]*?)<\/script>/)?.[1];
if (!importMap) throw new Error('importmapがありません');
// HTMLパーサーと同じ改行正規化。許可するinline scriptはこのimportmapだけ。
const hash = createHash('sha256').update(importMap.replace(/\r\n?/g, '\n')).digest('base64');
const assetHeaders = (await readFile(path.join(root, 'cloudflare', 'asset-headers'), 'utf8'))
  .replace('__IMPORT_MAP_HASH__', `'sha256-${hash}'`);
await writeFile(path.join(output, 'public', '_headers'), assetHeaders);
console.log(`Cloudflare公開用ファイルを${count}件準備しました。`);
