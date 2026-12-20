import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { parseEnv } from 'node:util';

// Read-only: inspect reachable history, index and tracked working files. Never log matches.
const git = (...args) =>
  execFileSync('git', args, { maxBuffer: 64 * 1024 * 1024, encoding: 'utf8' });
const known = new Set();
for (const file of ['server/.env', '.env', 'atlas-credentials.env']) {
  if (!existsSync(file)) continue;
  const env = parseEnv(readFileSync(file, 'utf8'));
  for (const [name, value] of Object.entries(env)) {
    if (!value || value.length < 8) continue;
    if (/SECRET|PASSWORD|PRIVATE_KEY|TOKEN/.test(name)) known.add(value);
    if (name.endsWith('MONGODB_URI') && value.includes('@')) {
      known.add(value);
      try {
        const url = new URL(value);
        if (url.password) {
          known.add(url.password);
          known.add(decodeURIComponent(url.password));
        }
      } catch {
        /* exact URI still checked */
      }
    }
  }
}
const patterns = [
  /mongodb(?:\+srv)?:\/\/[^\s/:@]+:[^\s/@]+@/i,
  /-----BEGIN (?:RSA |EC |OPENSSH |ENCRYPTED )?PRIVATE KEY-----/,
  /(?:gh[pousr]_[\w]{30,}|github_pat_[\w]{50,}|AKIA[A-Z0-9]{16})/,
  /(?:^|\n)\s*(?:JWT_SECRET|API_KEY|MONGODB_PASSWORD|ACCESS_TOKEN)\s*=\s*['"]?[a-z\d_+/\-.=]{24,}/i,
  /eyJ[A-Za-z0-9_-]{12,}\.eyJ[A-Za-z0-9_-]{12,}\.[A-Za-z0-9_-]{20,}/,
];
let findings = 0;
function inspect(value, source) {
  // The original assessment brief contains this exact non-secret example in its setup block.
  const input = value.replace(/^\s*JWT_SECRET=replace_with_the_generated_value\s*$/gm, '');
  const rule = patterns.findIndex((p) => p.test(input));
  if (rule !== -1 || [...known].some((v) => value.includes(v))) {
    findings++;
    console.error(
      'Review %s: %s',
      source,
      rule === -1 ? 'local secret match' : 'rule ' + (rule + 1),
    );
  }
}
function pathCheck(name) {
  if (
    /(?:^|\/)(?:[^/]*\.env(?:\..+)?|[^/]+\.(?:pem|key))$/i.test(name) &&
    !name.endsWith('.env.example')
  )
    findings++;
}
const objects = new Set();
const commits = git('rev-list', '--all').trim().split('\n').filter(Boolean);
for (const commit of commits) {
  inspect(git('show', '-s', '--format=%B', commit), commit);
  for (const line of git('ls-tree', '-r', '-z', commit).split('\0').filter(Boolean)) {
    const [metadata, name] = line.split('\t');
    pathCheck(name);
    if (metadata.includes(' blob ')) objects.add(metadata.split(' ')[2]);
  }
}
for (const row of git('ls-files', '--stage', '-z').split('\0').filter(Boolean)) {
  const [metadata, name] = row.split('\t');
  pathCheck(name);
  objects.add(metadata.split(' ')[1]);
  if (existsSync(name)) inspect(readFileSync(name, 'utf8'), name);
}
for (const hash of objects) inspect(git('cat-file', 'blob', hash), hash);
console.log(
  'Secret scan: %d commits, %d unique blobs plus tracked files, %d findings.',
  commits.length,
  objects.size,
  findings,
);
if (findings) process.exitCode = 1;
