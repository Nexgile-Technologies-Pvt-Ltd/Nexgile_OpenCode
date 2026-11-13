import { afterEach, describe, expect, it } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { scanCodeText, scanProjectCode } from '../code-scan.ts';

const AWS_KEY = ['AKIA', 'IOSFODNN7EXAMPLE'].join('');

const dirs: string[] = [];
function project(files: Record<string, string>): string {
  const root = mkdtempSync(join(tmpdir(), 'code-scan-'));
  dirs.push(root);
  for (const [file, content] of Object.entries(files)) {
    mkdirSync(join(root, file, '..'), { recursive: true });
    writeFileSync(join(root, file), content);
  }
  return root;
}

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const rules = (text: string, file: string) => scanCodeText(text, file).map(f => `${f.severity}:${f.rule}:${f.line}`);

describe('scanCodeText (MSH-08 /security-review)', () => {
  it('finds secrets with their severity and line', () => {
    expect(rules(`const a = 1\nconst key = "${AWS_KEY}"\n`, 'src/config.ts')).toContain('critical:secret.aws-access-key:2');
    expect(rules('-----BEGIN RSA PRIVATE KEY-----\nabc', 'deploy/key.pem.txt')).toContain('critical:secret.private-key:1');
    expect(rules(`token = "ghp_${'a'.repeat(36)}"`, 'a.py')).toContain('high:secret.api-token:1');
    expect(rules('password = "hunter22secret"', 'settings.py')).toContain('medium:secret.hardcoded-password:1');
    expect(rules('password = "${PASSWORD}"', 'settings.py')).toEqual([]);
  });

  // A hard-coded Stripe live key was reported as a MEDIUM "hard-coded secret", so /security-review --fix
  // (which fixes CRITICAL and HIGH findings) left it in the code
  it('reports Stripe live keys as API tokens, once', () => {
    const live = `sk_live_${'51HxQ2kExample'}${'0'.repeat(12)}`
    expect(rules(`const API_KEY = '${live}'`, 'src/users.js')).toEqual(['high:secret.api-token:1'])
    expect(rules(`stripe.key = "rk_live_${'a1'.repeat(12)}"`, 'pay.py')).toEqual(['high:secret.api-token:1'])
    // A test key is not a live one: only the generic rule, when it is assigned to a key name
    expect(rules(`const API_KEY = 'sk_test_${'a'.repeat(24)}'`, 'src/users.js')).toEqual(['medium:secret.hardcoded-password:1'])
    // The generic rule still reports other lines of the same file
    expect(rules(`const API_KEY = '${live}'\npassword = "hunter22secret"`, 'a.py')).toEqual(['high:secret.api-token:1', 'medium:secret.hardcoded-password:2'])
  });

  it('finds injection-prone code in source files only', () => {
    expect(rules('exec(`git log ${branch}`)', 'a.ts')).toContain('high:code.shell-injection:1');
    expect(rules('subprocess.run(cmd, shell=True)', 'a.py')).toContain('high:code.shell-injection:1');
    expect(rules('db.query(`SELECT * FROM users WHERE id = ${id}`)', 'a.ts')).toContain('high:code.sql-concatenation:1');
    expect(rules('cur.execute("SELECT * FROM t WHERE n = \'" + name)', 'a.py')).toContain('high:code.sql-concatenation:1');
    expect(rules('el.innerHTML = html', 'a.js')).toContain('medium:code.html-injection:1');
    expect(rules('eval(input)', 'a.js')).toContain('medium:code.eval:1');
    expect(rules('data = pickle.loads(body)', 'a.py')).toContain('high:code.unsafe-deserialization:1');
    expect(rules("createHash('md5')", 'a.ts')).toContain('low:code.weak-hash:1');
    expect(rules('https.request({ rejectUnauthorized: false })', 'a.ts')).toContain('high:code.tls-disabled:1');
    // Prose about eval in Markdown is not code
    expect(rules('Never call eval(input) here.', 'README.md')).toEqual([]);
    // Safe code
    expect(rules('db.query("SELECT * FROM users WHERE id = ?", [id])\nel.innerHTML === x\nretrieval(x)', 'a.ts')).toEqual([]);
  });
});

describe('scanProjectCode', () => {
  it('walks the project, skips dependencies and builds, and sorts by severity', () => {
    const root = project({
      'src/config.ts': `export const key = "${AWS_KEY}"\n`,
      'src/view.ts': 'el.innerHTML = html\n',
      'node_modules/lib/index.js': `const k = "${AWS_KEY}"`,
      'dist/app.js': 'eval(x)',
      'image.png': '\u0000\u0001binary',
    });
    const result = scanProjectCode(root);
    expect(result.fileCount).toBe(2);
    expect(result.findings.map(f => `${f.severity} ${f.file}:${f.line}`)).toEqual(['critical src/config.ts:1', 'medium src/view.ts:1']);
    expect(result.omitted).toBe(0);
  });

  it('scans only the listed files and caps the findings', () => {
    const root = project({ 'a.ts': 'eval(a)\neval(b)\neval(c)', 'b.ts': `const k = "${AWS_KEY}"` });
    const only = scanProjectCode(root, { files: ['a.ts', '../outside.ts'] });
    expect(only.fileCount).toBe(1);
    expect(only.findings.every(f => f.file === 'a.ts')).toBe(true);
    const capped = scanProjectCode(root, { maxFindings: 2 });
    expect(capped.findings.map(f => f.severity)).toEqual(['critical', 'medium']);
    expect(capped.omitted).toBe(2);
  });
});
