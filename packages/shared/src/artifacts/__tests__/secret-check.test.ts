/**
 * ART-23 (#256): the secret check on artifact writes and on a version leaving the app.
 * Key-shaped test values are built from parts, so this file holds no key a scanner would flag.
 */
import { afterEach, beforeEach, describe, expect, it, spyOn } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  ARTIFACT_SECRET_RULES,
  ArtifactSecretError,
  assertNoNewSecretAfterEdits,
  assertNoSecretInContent,
  assertNoSecretInData,
  assertNoSecretInEdits,
  checkArtifactVersionSecrets,
  findSecretsInContent,
  findSecretsInData,
} from '../secret-check.ts';
import { createArtifact, updateArtifact } from '../store.ts';
import { disableDebug, enableDebug, isDebugEnabled } from '../../utils/debug.ts';

const j = (...parts: string[]) => parts.join('');
export const KEYS = {
  aws: j('AKIA', 'Z7QW3RTY', 'UIOP4ASD'),
  privateKey: j('-----BEGIN ', 'RSA PRIVATE KEY-----\nMIIEow', 'IBAAKCAQEA', 'x7Qz'.repeat(12), '\n-----END RSA PRIVATE KEY-----'),
  anthropic: j('sk-', 'ant-', 'api03-', 'Zx9Qw8Er7Ty6Ui5Op4As3Df2Gh1Jk'), // gitleaks:allow: a test value, not a secret (OPS-05)
  github: j('gh', 'p_', 'A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6Q7r8'),
  jwt: j('eyJ', 'hbGciOiJIUzI1NiJ9', '.', 'eyJ', 'zdWIiOiIxMjM0NTY3ODkwIn0', '.', 'dozjgNryP4J3jVmNHl0w5N_XgL0n3I9PlFUP0THsR8U'),
  bearer: j('Bearer ', 'a1B2c3D4e5F6g7H8i9J0k1L2m3'),
  stripeTest: j('sk', '_test_', '4eC39HqLyjWDarjtT1zdp7dc'),
  skWord: j('sk-', 'svcacct-', 'Ab3dEf6hIj9kLm2nOp5qRs8t'),
  dbUrl: j('postgres://', 'admin:', 'Hunter2Secret', '@db.internal:5432/app'),
};

describe('findSecretsInContent', () => {
  it('finds each credential shape, named by its rule and line, never by its value', () => {
    for (const [name, key] of Object.entries(KEYS)) {
      const content = `# Setup\n\nRun it.\n\nvalue: ${key}\n`;
      const found = findSecretsInContent(content);
      expect({ name, found: found.length > 0 }).toEqual({ name, found: true });
      expect(found[0]!.line).toBe(5);
      expect(JSON.stringify(found)).not.toContain(key);
    }
  });

  it('passes prose about keys, placeholders, CSS class names and example connection strings', () => {
    for (const text of [
      'Keep your API keys in a password manager. Rotate the secret token every month.',
      'Set OPENAI_API_KEY=<API_KEY> and pass a Bearer token in the Authorization header.',
      '<div class="sk-circle-bounce-delay sk-fading-circle"></div>',
      'postgres://user:password@localhost:5432/app and mysql://root:${DB_PASSWORD}@db/app',
      'password = "hunter22"  // the code scan\'s loose rule is not used for artifacts',
      '-----BEGIN PUBLIC KEY-----',
    ]) {
      expect({ text, found: findSecretsInContent(text) }).toEqual({ text, found: [] });
    }
  });

  it('decodes data: URIs, so a key in an embedded file is found', () => {
    const embedded = Buffer.from(`metadata ${KEYS.aws} end`, 'latin1').toString('base64');
    const found = findSecretsInContent(`<img src="data:image/png;base64,${embedded}">`);
    expect(found).toEqual([{ rule: 'secret.aws-access-key', label: 'an AWS access key', place: { in: 'embedded' } }]);
  });

  it('reuses the code scan rules except its loose password rule', () => {
    const ids = ARTIFACT_SECRET_RULES.map(rule => rule.id);
    expect(ids).toEqual(expect.arrayContaining(['secret.aws-access-key', 'secret.private-key', 'secret.api-token', 'secret.jwt', 'secret.bearer-token']));
    expect(ids).not.toContain('secret.hardcoded-password');
  });
});

describe('refusals', () => {
  it('a create with a key is refused naming the rule and the line, without the key', () => {
    let error: unknown;
    try {
      assertNoSecretInContent(`# Setup page\n\nAWS_ACCESS_KEY_ID=${KEYS.aws}\n`, 'create');
    } catch (caught) {
      error = caught;
    }
    expect(error).toBeInstanceOf(ArtifactSecretError);
    const refusal = error as ArtifactSecretError;
    expect(refusal.problem).toBe('secret');
    expect(refusal.field).toBe('content');
    expect(refusal.message).toContain('an AWS access key in the content, line 3');
    expect(refusal.message).toContain('Nothing was written');
    expect(refusal.message).not.toContain(KEYS.aws);
  });

  it("an edit's new text is checked, named by its position", () => {
    expect(() => assertNoSecretInEdits([{ new: 'fine' }, { new: `token: ${KEYS.github}` }], 'a-1')).toThrow('edit 2 (its new text), line 1');
    expect(() => assertNoSecretInEdits([{ new: 'Use <GITHUB_TOKEN> here.' }], 'a-1')).not.toThrow();
  });

  it('a data write with a JWT is refused by its key path', () => {
    const patch = { set: { session: { label: 'Signed in', token: KEYS.jwt } }, appendSeries: { visits: [{ v: 1 }] } };
    expect(findSecretsInData(patch)).toEqual([{ rule: 'secret.jwt', label: 'a JSON Web Token', place: { in: 'data', key: 'set.session.token' } }]);
    expect(() => assertNoSecretInData(patch, 'tracker-1')).toThrow('data key set.session.token');
    expect(() => assertNoSecretInData({ set: { total: 3, note: 'API keys rotate monthly' } }, 'tracker-1')).not.toThrow();
  });

  it('logs the rule and place, never the value', () => {
    const lines: string[] = [];
    const spies = [spyOn(process.stderr, 'write').mockImplementation(((chunk: unknown) => { lines.push(String(chunk)); return true; }) as typeof process.stderr.write)];
    const wasOn = isDebugEnabled();
    enableDebug();
    try {
      expect(() => assertNoSecretInContent(`key ${KEYS.anthropic}`, 'update', 'notes-1')).toThrow();
    } finally {
      for (const spy of spies) spy.mockRestore();
      if (!wasOn) disableDebug();
    }
    const logged = lines.join('\n');
    expect(logged).toContain('secret check refused update of notes-1: secret.api-token at {"in":"content"} line 1');
    expect(logged).not.toContain(KEYS.anthropic);
  });
});

describe('checkArtifactVersionSecrets (before an export)', () => {
  let root: string;
  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'artifact-secrets-'));
  });
  afterEach(() => {
    rmSync(root, { recursive: true, force: true });
  });

  it('blocks an older version that holds a private key, with its location; the clean current one may leave', async () => {
    // Written straight to the store, as a version from before this check would be
    const written = await createArtifact(root, {
      type: 'doc',
      name: 'Server notes',
      description: 'How the server is set up.',
      icon: 'note',
      content: `# Server\n\nThe deploy key:\n\n${KEYS.privateKey}\n`,
      provenance: { sessionId: 's', turnId: 't', place: 'chat', createdBy: 'agent' },
      owner: { kind: 'session', sessionId: 's' },
      origin: 'local',
      author: 'agent',
    });
    await updateArtifact(root, written.config.id, { base: 1, content: '# Server\n\nThe deploy key is in the vault.\n', author: 'user' });

    const older = await checkArtifactVersionSecrets(root, written.config.id, 1);
    expect(older.findings).toEqual([{ rule: 'secret.private-key', label: 'a private key block', place: { in: 'content' }, line: 5 }]);
    expect(older.message).toBe('"Server notes" version 1 holds what looks like a private key block in the content, line 5, so it cannot leave the app. Remove it in a new version, then export again.');
    expect(older.message).not.toContain('MIIE');

    const current = await checkArtifactVersionSecrets(root, written.config.id);
    expect(current).toMatchObject({ version: 2, findings: [], message: null });
  });
});

describe('a key that edits put together', () => {
  it('is refused when the version they make holds a key its base did not, though no edit holds one', () => {
    const key = ['AKIA', 'QWERTYUIOPASDFGH'].join('');
    expect(() => assertNoNewSecretAfterEdits(`a: ${key.slice(0, 8)}`, `a: ${key}`, 'art-1')).toThrow(ArtifactSecretError);
    expect(() => assertNoNewSecretAfterEdits('db://app:@h', 'db://app:h4rdT0guess@h', 'art-1')).toThrow(ArtifactSecretError);
    // a key the base already held is not the edits' doing
    expect(() => assertNoNewSecretAfterEdits(`a: ${key}`, `b: ${key}`, 'art-1')).not.toThrow();
  });
});
