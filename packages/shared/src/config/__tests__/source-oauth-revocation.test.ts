/**
 * WEB-16: a generic OAuth API source may name its RFC 7009 revocation endpoint (`api.oauth.revocationUrl`), which
 * Sign out calls before the credential is deleted. The schema takes a URL only; without it the source is valid as
 * before.
 */

import { describe, expect, it } from 'bun:test';
import { validateSourceConfig } from '../validators.ts';

function apiSource(oauth: Record<string, unknown>) {
  return {
    id: 'notes-id',
    name: 'Notes',
    slug: 'notes',
    enabled: true,
    provider: 'notes',
    type: 'api',
    api: {
      baseUrl: 'https://api.notes.example/',
      authType: 'oauth',
      oauth: { authorizationUrl: 'https://notes.example/oauth/authorize', tokenUrl: 'https://notes.example/oauth/token', clientId: 'client', ...oauth },
    },
  };
}

describe('source schema: api.oauth.revocationUrl', () => {
  it('accepts an oauth block with or without a revocation URL', () => {
    expect(validateSourceConfig(apiSource({})).valid).toBe(true);
    expect(validateSourceConfig(apiSource({ revocationUrl: 'https://notes.example/oauth/revoke' })).valid).toBe(true);
  });

  it('refuses a revocation URL that is not a URL', () => {
    const result = validateSourceConfig(apiSource({ revocationUrl: 'revoke here' }));
    expect(result.valid).toBe(false);
    expect(result.errors.map(e => e.path)).toContain('api.oauth.revocationUrl');
  });
});
