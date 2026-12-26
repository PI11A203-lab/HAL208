import { execFileSync } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// 値はエラーやCIログへ出さない。既知の形式と、直書きされた長い認証値を検出する。
const rules = [
  ['AI API key', /\bsk-(?:proj-|svcacct-|ant-api\d+-)?[A-Za-z0-9_-]{20,}\b/g],
  ['Google API key', /\bAIza[A-Za-z0-9_-]{35}\b/g],
  ['GitHub token', /\b(?:gh[pousr]_[A-Za-z0-9]{36,}|github_pat_[A-Za-z0-9_]{70,})\b/g],
  ['AWS access key', /\b(?:AKIA|ASIA)[A-Z0-9]{16}\b/g],
  ['npm token', /\bnpm_[A-Za-z0-9]{36,}\b/g],
  ['private key', /-----BEGIN (?:RSA |EC |OPENSSH |DSA |ENCRYPTED )?PRIVATE KEY-----/g],
  ['literal credential', /\b(?:[a-z][a-z0-9]*[_-])*(?:api[_-]?key|api[_-]?token|access[_-]?token|auth[_-]?token|client[_-]?secret|secret[_-]?(?:access[_-]?)?key|password)\s*["']?\s*[:=]\s*["'][A-Za-z0-9_+/.=-]{20,}["']/gi],
];

export function secretFindings(text) {
  return rules.flatMap(([rule, pattern]) => [...text.matchAll(new RegExp(pattern))].map(match => ({
    rule, line: text.slice(0, match.index).split('\n').length,
  })));
}

export function sensitivePath(file) {
  return file.split(/[\\/]/).some(part =>
    /^(?:\.git|\.wrangler|\.codex|\.agents|\.aws|\.ssh)$/.test(part) ||
    /^(?:\.env(?:\..*)?|\.dev\.vars(?:\..*)?)$/.test(part) && part !== '.env.example' ||
    /^(?:credentials|service-account[^/]*)\.json$/i.test(part) || /\.(?:pem|key|p12|pfx)$/i.test(part));
}

export async function checkFiles(root, files) {
  const findings = [];
  for (const file of files) {
    if (sensitivePath(file)) { findings.push({ file, rule: 'sensitive file', line: 0 }); continue; }
    if (!/\.(?:js|mjs|cjs|json|jsonc|html|css|svg|md|yml|yaml|toml|ini|txt|ps1|py|sh)$|(?:^|\/)(?:\.env\.example|asset-headers)$/i.test(file)) continue;
    let text;
    try { text = await readFile(path.resolve(root, file), 'utf8'); }
    catch (error) { if (error.code === 'ENOENT') continue; throw error; }
    findings.push(...secretFindings(text).map(finding => ({ file, ...finding })));
  }
  if (findings.length) throw new Error(findings.map(x => `${x.file}:${x.line}: ${x.rule} (value redacted)`).join('\n'));
}

export async function checkRepository(root) {
  const files = execFileSync('git', ['ls-files', '-z'], { cwd: root, encoding: 'utf8' }).split('\0').filter(Boolean);
  await checkFiles(root, files);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  try {
    await checkRepository(root);
    if (process.argv.includes('--history')) {
      const history = execFileSync('git', ['log', '--all', '--format=commit %H', '--patch', '--no-ext-diff'], {
        cwd: root, encoding: 'utf8', maxBuffer: 128 * 1024 * 1024, stdio: ['ignore', 'pipe', 'ignore'],
      });
      const findings = secretFindings(history);
      if (findings.length) throw new Error(`Git history: ${findings.length} suspected credential(s), values redacted. Review locally and rotate confirmed exposures.`);
    }
    console.log('Secret check passed (known patterns; values are never logged).');
  } catch (error) { console.error(error.message); process.exitCode = 1; }
}
