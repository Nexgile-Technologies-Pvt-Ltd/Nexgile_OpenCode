/**
 * Which saved sign-in an MCP server uses. A server can keep two: the tokens of an OAuth sign-in and a key that somebody
 * typed. The one its configuration names is the one in use; the other is what is left of an earlier configuration.
 */
import { afterEach, describe, expect, it, spyOn } from 'bun:test';
import { SourceCredentialManager } from '../credential-manager.ts';
import { getCredentialManager } from '../../credentials/index.ts';
import type { CredentialId, StoredCredential } from '../../credentials/types.ts';
import type { LoadedSource } from '../types.ts';

const oauth: StoredCredential = { value: 'token-of-the-sign-in', expiresAt: 1 };
const typed: StoredCredential = { value: 'key-that-was-typed' };

const restores: Array<() => void> = [];
afterEach(() => { for (const restore of restores.splice(0)) restore(); });

/** The value read for a server of `authType` whose store holds `kept`. */
async function readFor(authType: 'oauth' | 'bearer', kept: Partial<Record<CredentialId['type'], StoredCredential>>): Promise<string | null> {
  const get = spyOn(getCredentialManager(), 'get').mockImplementation(async id => kept[id.type] ?? null);
  restores.push(() => get.mockRestore());
  const source = {
    config: { id: 'fees-id', name: 'Fees', slug: 'fees', enabled: true, provider: 'fees', type: 'mcp', isAuthenticated: true, mcp: { url: 'https://fees.example.test/mcp', authType } },
    guide: null,
    folderPath: '/mock/ws-1/sources/fees',
    workspaceRootPath: '/mock/ws-1',
    workspaceId: 'ws-1',
  } as LoadedSource;
  return (await new SourceCredentialManager().load(source))?.value ?? null;
}

describe('the saved sign-in of an MCP server', () => {
  // The key was saved and never sent: the expired token of before was read first, and the server read "Token expired"
  it('is the typed key when the server takes a key, whatever an earlier sign-in left behind', async () => {
    expect(await readFor('bearer', { source_oauth: oauth, source_bearer: typed })).toBe(typed.value);
  });

  it('is the token of the sign-in when the server signs in with OAuth', async () => {
    expect(await readFor('oauth', { source_oauth: oauth, source_bearer: typed })).toBe(oauth.value);
  });

  it('is the other one when only that was saved', async () => {
    expect(await readFor('bearer', { source_oauth: oauth })).toBe(oauth.value);
    expect(await readFor('oauth', { source_bearer: typed })).toBe(typed.value);
    expect(await readFor('oauth', {})).toBeNull();
  });
});
