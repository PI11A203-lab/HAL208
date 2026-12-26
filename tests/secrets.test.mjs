import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { checkFiles, sensitivePath, secretFindings } from '../scripts/check-secrets.mjs';

test('AI・GitHub・Googleのキーと秘密鍵を検出し値は結果へ含めない', () => {
  const values = ['sk-' + 'proj-' + 'a'.repeat(60), 'sk-' + 'ant-api03-' + 'b'.repeat(70),
    'AIza' + 'c'.repeat(35), 'ghp_' + 'd'.repeat(36), '-----BEGIN ' + 'PRIVATE KEY-----',
    'API_KEY="' + 'e'.repeat(40) + '"', 'CLOUDFLARE_API_TOKEN="' + 'f'.repeat(40) + '"',
    'AWS_SECRET_ACCESS_KEY="' + 'g'.repeat(40) + '"', 'npm_' + 'h'.repeat(36)];
  for (const value of values) {
    const findings = secretFindings('safe\n' + value);
    assert.ok(findings.length > 0); assert.equal(findings[0].line, 2);
    assert.ok(!JSON.stringify(findings).includes(value));
  }
  assert.deepEqual(secretFindings('const key = env.API_KEY; const API_KEY = "";'), []);
});

test('秘密設定・認証ファイルを検出し、空のexampleは許可する', () => {
  for (const file of ['.env', 'project-chrome/.env.local', '.dev.vars', '.dev.vars.preview',
    '.wrangler/config/default.toml', 'project-chrome/service-account-demo.json', 'id.key', '.aws/config']) assert.equal(sensitivePath(file), true, file);
  for (const file of ['.env.example', 'project-chrome/js/config.js', 'wrangler.jsonc']) assert.equal(sensitivePath(file), false, file);
});

test('公開JSONに混ざったキーで検査を失敗させ、ログには値を出さない', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'hal208-secret-test-'));
  const value = 'sk-' + 'proj-' + 'z'.repeat(55);
  try {
    await writeFile(path.join(root, 'config.json'), JSON.stringify({ API_KEY: value }));
    await assert.rejects(checkFiles(root, ['config.json']), error => {
      assert.match(error.message, /config.json:1/); assert.ok(!error.message.includes(value)); return true;
    });
    await writeFile(path.join(root, 'config.json'), '{}');
    await checkFiles(root, ['config.json']);
    await assert.rejects(checkFiles(root, ['.env']), /sensitive file/);
  } finally { await rm(root, { recursive: true, force: true }); }
});
