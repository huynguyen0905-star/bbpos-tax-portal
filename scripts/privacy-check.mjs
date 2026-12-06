import { readdir, readFile, lstat } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

// A conservative release/commit hygiene check, not a guarantee that arbitrary
// future text contains no personal information. Reports locations, never values.
const root = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
const skipped = new Set(['.git', 'node_modules', 'dist', '.test-dist', '.test-build', 'coverage', '.runtime']);
const forbiddenDirs = new Set(['data', 'storage', 'uploads', 'downloads', 'backups', 'logs', 'sessions', 'cookies', 'credentials', 'secrets']);
const forbiddenExt = /\.(?:pem|key|p12|pfx|jks|keystore|crt|cer|log|db|sqlite3?|dump|har|pdf|xml|xlsx?|csv|zip|tar|tgz|gz|bundle)$/i;
const findings = [];
const add = (file, line, category) => findings.push({ file, line, category });

async function walk(dir = '') {
  const files = [];
  for (const item of await readdir(path.join(root, dir), { withFileTypes: true })) {
    if (skipped.has(item.name)) continue;
    const rel = path.posix.join(dir, item.name);
    if (item.isDirectory()) files.push(...await walk(rel));
    else files.push(rel);
  }
  return files;
}

const git = spawnSync('git', ['ls-files', '-z', '--cached'], { cwd: root, encoding: 'utf8' });
const tracked = git.status === 0 ? git.stdout.split('\0').filter(Boolean) : [];
const files = [...new Set(tracked.length ? tracked : await walk())].sort();
const synthetic = value => /^(?:fake|test|synthetic|demo|example)(?:[-_: ]|$)/i.test(value)
  || /^(?:0{9,13}|0{8}\d{2})(?:-0{3})?$/.test(value);

for (const file of files) {
  const pieces = file.split('/');
  const basename = pieces.at(-1);
  if (pieces.some(p => forbiddenDirs.has(p)) || forbiddenExt.test(basename)
    || (/^\.env(?:\.|$)/.test(basename) && basename !== '.env.example')
    || ['.npmrc', '.netrc', '.git-credentials'].includes(basename)) add(file, 0, 'forbidden-runtime-or-secret-file');
  const absolute = path.join(root, file);
  const stat = await lstat(absolute).catch(() => null);
  if (!stat) { add(file, 0, 'tracked-file-missing'); continue; }
  if (stat.isSymbolicLink()) { add(file, 0, 'symlink-not-allowed'); continue; }
  const bytes = await readFile(absolute);
  if (bytes.includes(0)) { add(file, 0, 'unexpected-binary-file'); continue; }
  const text = bytes.toString('utf8');
  const lineAt = at => text.slice(0, at).split('\n').length;
  const checks = [
    ['private-key', /-----BEGIN (?:RSA |EC |OPENSSH |DSA )?PRIVATE KEY-----/g],
    ['jwt-token', /\beyJ[A-Za-z0-9_-]{12,}\.[A-Za-z0-9_-]{12,}\.[A-Za-z0-9_-]{12,}\b/g],
    ['provider-key', /\b(?:ghp_[A-Za-z0-9]{24,}|github_pat_[A-Za-z0-9_]{24,}|sk-(?:proj-)?[A-Za-z0-9_-]{24,}|AKIA[0-9A-Z]{16})\b/g],
    ['credential-in-url', /https?:\/\/[^\s/@:]+:[^\s/@]+@/g],
    ['personal-home-path', /\/(?:Users|home)\/[A-Za-z0-9_.-]+\//g],
  ];
  for (const [category, regex] of checks) for (const hit of text.matchAll(regex)) add(file, lineAt(hit.index), category);
  for (const hit of text.matchAll(/\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi)) {
    if (!/@(?:example\.(?:com|org|net|invalid)|test\.invalid)$/i.test(hit[0])) add(file, lineAt(hit.index), 'email-address');
  }
  for (const hit of text.matchAll(/(?<![A-Za-z0-9])\d{9,13}(?:-\d{3})?(?![A-Za-z0-9])/g)) {
    if (!synthetic(hit[0])) add(file, lineAt(hit.index), 'possible-phone-or-tax-id');
  }
  for (const hit of text.matchAll(/\b(?:password|apiKey|accessToken|refreshToken|token|secret)\s*[:=]\s*(['"])([^'"\n]*)\1/g)) {
    if (hit[2] && !synthetic(hit[2])) add(file, lineAt(hit.index), 'literal-credential-review');
  }
  if (basename === '.env.example') {
    for (const [index, line] of text.split('\n').entries()) {
      if (/^[A-Za-z_][A-Za-z0-9_]*=.+/.test(line)) add(file, index + 1, 'nonempty-environment-template');
    }
  }
}

const unique = [...new Map(findings.map(f => [`${f.file}:${f.line}:${f.category}`, f])).values()];
if (unique.length) {
  console.error(JSON.stringify({ status: 'review-required', filesScanned: files.length, findings: unique }, null, 2));
  process.exitCode = 1;
} else {
  console.log(JSON.stringify({ status: 'pass', filesScanned: files.length, scope: tracked.length ? 'tracked-source-files' : 'candidate-source-files', findings: 0 }));
}
