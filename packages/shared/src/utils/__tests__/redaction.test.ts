/**
 * URL log redaction: query VALUES are a credential channel (query-auth
 * sources put the API key there), so redactUrlForLog must never let one
 * through — while keeping enough shape (origin, path, param names) for the
 * log line to stay useful.
 */

import { describe, test, expect } from 'bun:test';
import {
  REDACTED_VALUE,
  redactSecretsInText,
  redactSensitiveHeaders,
  redactSensitiveValues,
  redactUrlForLog,
  SENSITIVE_HEADER_NAMES,
} from '../redaction.ts';

describe('redactSensitiveValues cycle handling', () => {
  test('a diamond (same object under two keys, no cycle) is preserved in BOTH branches', () => {
    const shared = { total: 42, nested: { label: 'x' } };
    const out = redactSensitiveValues({ a: shared, b: shared, list: [shared] });
    expect(out.a).toEqual(shared);
    expect(out.b).toEqual(shared); // was '[Circular]' with visited-set semantics
    expect(out.list[0]).toEqual(shared);
  });

  test('a genuine cycle still collapses to [Circular]', () => {
    const node: Record<string, unknown> = { name: 'root' };
    node.self = node;
    const out = redactSensitiveValues(node) as Record<string, unknown>;
    expect(out.name).toBe('root');
    expect(out.self).toBe('[Circular]');
  });

  test('sensitive keys and the depth cap are unchanged', () => {
    const out = redactSensitiveValues({ apiKey: 'sk-live', safe: 1 });
    expect(out.apiKey).toBe(REDACTED_VALUE);
    expect(out.safe).toBe(1);

    let deep: Record<string, unknown> = { leaf: true };
    for (let i = 0; i < 12; i++) deep = { child: deep };
    expect(JSON.stringify(redactSensitiveValues(deep))).toContain('[MaxDepth]');
  });
});

describe('redactUrlForLog', () => {
  test('replaces every query value, keeps origin + path + param names', () => {
    const out = redactUrlForLog('https://api.example.com/v2/search?api_key=sk-live-9f8e7d&q=budapest');
    expect(out).toBe(`https://api.example.com/v2/search?api_key=${REDACTED_VALUE}&q=${REDACTED_VALUE}`);
    expect(out).not.toContain('sk-live-9f8e7d');
    expect(out).not.toContain('budapest');
  });

  test('dedupes repeated parameter names', () => {
    const out = redactUrlForLog('https://api.example.com/x?tag=a&tag=b&tag=c');
    expect(out).toBe(`https://api.example.com/x?tag=${REDACTED_VALUE}`);
  });

  test('no query → plain origin + path (no trailing "?")', () => {
    expect(redactUrlForLog('https://api.example.com/v1/ping')).toBe('https://api.example.com/v1/ping');
  });

  test('drops userinfo and fragment', () => {
    const out = redactUrlForLog('https://user:hunter2@api.example.com/path#access_token=abc');
    expect(out).toBe('https://api.example.com/path');
    expect(out).not.toContain('hunter2');
    expect(out).not.toContain('access_token');
  });

  test('unparseable input yields a fixed placeholder, never the raw string', () => {
    expect(redactUrlForLog('not a url ?api_key=leaky')).toBe('[unparseable-url]');
    expect(redactUrlForLog('')).toBe('[unparseable-url]');
  });
});

describe('headers and GitHub tokens (PLT-01)', () => {
  test('SENSITIVE_HEADER_NAMES covers the CSRF token, GitLab webhook token and GitHub webhook signature', () => {
    for (const name of ['x-csrf-token', 'x-gitlab-token', 'x-hub-signature-256'] as const) {
      expect(SENSITIVE_HEADER_NAMES).toContain(name);
    }
    const out = redactSensitiveHeaders({
      'X-CSRF-Token': 'csrf-secret-value',
      'X-Gitlab-Token': 'gitlab-secret-value',
      'X-Hub-Signature-256': 'sha256=abcdef0123456789',
      'Content-Type': 'application/json',
    });
    expect(JSON.stringify(out)).not.toContain('csrf-secret-value');
    expect(JSON.stringify(out)).not.toContain('gitlab-secret-value');
    expect(JSON.stringify(out)).not.toContain('abcdef0123456789');
    expect(out['Content-Type']).toBe('application/json');
  });

  test('a classic ghs_ token (36 letters and digits) is masked', () => {
    const token = `ghs_${'A1b2C3d4E5'.repeat(3)}abcdef`;
    expect(token.length).toBe(40);
    const out = redactSecretsInText(`git clone https://x-access-token:${token}@github.com/o/r.git failed`);
    expect(out).not.toContain(token);
    expect(out).not.toContain(token.slice(4));
  });

  test('a stateless ghs_<app id>_<JWT> installation token is masked whole', () => {
    const jwt = 'eyJhbGciOiJSUzI1NiJ9.eyJpc3MiOiIxMjM0NSIsImV4cCI6MTc2NDM2MDAwMH0.c2lnbmF0dXJlLXBhcnQtb2YtdGhlLWp3dA';
    const token = `ghs_123456_${jwt}`;
    const out = redactSecretsInText(`token: ${token} (expires soon)`);
    expect(out).not.toContain(jwt);
    expect(out).not.toContain(jwt.split('.')[1]);
    expect(out).not.toContain(jwt.split('.')[2]);
    expect(out).toContain('(expires soon)');
  });

  test('short ghs_ look-alikes in ordinary text are left alone', () => {
    expect(redactSecretsInText('the ghs_x flag')).toBe('the ghs_x flag');
  });
});
