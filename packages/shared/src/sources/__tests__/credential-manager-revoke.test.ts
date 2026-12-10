/**
 * `SourceCredentialManager.revokeAtServer` (RFC 7009) before a source's credential is deleted: MCP sources whose server
 * publishes `revocation_endpoint` (HND-03), and generic OAuth API sources (WEB-16): discovered from `baseUrl`, or
 * named by `api.oauth.revocationUrl`. Against a real HTTP server on loopback that records what it is sent. Never
 * throws: signing out goes on when the server refuses or cannot be reached.
 */
import { afterAll, afterEach, beforeAll, describe, expect, it, spyOn } from 'bun:test';
import { SourceCredentialManager } from '../credential-manager.ts';
import type { FolderSourceConfig, LoadedSource } from '../types.ts';
import type { StoredCredential } from '../../credentials/types.ts';

interface Received { path: string; form: Record<string, string> }

let server: ReturnType<typeof Bun.serve>;
let base = '';
const received: Received[] = [];
let revokeStatus = 200;

beforeAll(() => {
  server = Bun.serve({
    port: 0,
    hostname: '127.0.0.1',
    async fetch(req) {
      const url = new URL(req.url);
      if (url.pathname === '/.well-known/oauth-authorization-server') {
        return Response.json({ issuer: base, authorization_endpoint: `${base}/authorize`, token_endpoint: `${base}/token`, revocation_endpoint: `${base}/revoke` });
      }
      if (req.method === 'POST' && (url.pathname === '/revoke' || url.pathname === '/custom/revoke')) {
        received.push({ path: url.pathname, form: Object.fromEntries(new URLSearchParams(await req.text())) });
        return new Response(null, { status: revokeStatus });
      }
      return new Response('not found', { status: 404 });
    },
  });
  base = `http://127.0.0.1:${server.port}`;
});
afterAll(() => server.stop(true));

let loadSpy: { mockRestore(): void } | null = null;
afterEach(() => {
  loadSpy?.mockRestore();
  loadSpy = null;
  received.length = 0;
  revokeStatus = 200;
});

function source(config: Partial<FolderSourceConfig>): LoadedSource {
  return {
    config: { id: 'id', name: 'Docs', slug: 'docs', enabled: true, provider: 'fake-docs', type: 'api', isAuthenticated: true, ...config } as FolderSourceConfig,
    guide: null,
    folderPath: '/mock/path',
    workspaceRootPath: '/mock/workspace',
    workspaceId: 'mock-workspace',
  };
}

function managerWith(credential: StoredCredential | null): SourceCredentialManager {
  const manager = new SourceCredentialManager();
  loadSpy = spyOn(manager, 'load').mockImplementation(async () => credential);
  return manager;
}

const signedIn: StoredCredential = { value: 'access-1', refreshToken: 'refresh-1', clientId: 'registered-client', expiresAt: Date.now() + 3_600_000 };

describe('revokeAtServer (RFC 7009)', () => {
  it('an MCP source: at the revocation_endpoint its server publishes, with the refresh token', async () => {
    const manager = managerWith(signedIn);
    expect(await manager.revokeAtServer(source({ type: 'mcp', api: undefined, mcp: { transport: 'http', url: `${base}/mcp`, authType: 'oauth' } }))).toBe(true);
    expect(received).toEqual([{ path: '/revoke', form: { token: 'refresh-1', client_id: 'registered-client', token_type_hint: 'refresh_token' } }]);
  });

  it('an API source discovered from baseUrl: at the discovered endpoint, with the registered client', async () => {
    const manager = managerWith(signedIn);
    expect(await manager.revokeAtServer(source({ api: { baseUrl: `${base}/api/`, authType: 'oauth' } }))).toBe(true);
    expect(received).toEqual([{ path: '/revoke', form: { token: 'refresh-1', client_id: 'registered-client', token_type_hint: 'refresh_token' } }]);
  });

  it('an API source with an oauth block: at its revocationUrl, with its client id and secret', async () => {
    const manager = managerWith({ value: 'access-2', refreshToken: 'refresh-2' });
    const explicit = source({
      api: {
        baseUrl: `${base}/api/`,
        authType: 'oauth',
        oauth: { authorizationUrl: `${base}/authorize`, tokenUrl: `${base}/token`, clientId: 'config-client', clientSecret: 'config-secret', revocationUrl: `${base}/custom/revoke` },
      },
    });
    expect(await manager.revokeAtServer(explicit)).toBe(true);
    expect(received).toEqual([{ path: '/custom/revoke', form: { token: 'refresh-2', client_id: 'config-client', client_secret: 'config-secret', token_type_hint: 'refresh_token' } }]);
  });

  it('an access token alone is sent with its own hint', async () => {
    const manager = managerWith({ value: 'access-only', clientId: 'registered-client' });
    expect(await manager.revokeAtServer(source({ api: { baseUrl: `${base}/api/`, authType: 'oauth' } }))).toBe(true);
    expect(received[0]?.form).toEqual({ token: 'access-only', client_id: 'registered-client', token_type_hint: 'access_token' });
  });

  it('sends nothing for an oauth block without revocationUrl, a built-in provider, a non-OAuth source or no credential', async () => {
    const cases: Array<[LoadedSource, StoredCredential | null]> = [
      [source({ api: { baseUrl: `${base}/api/`, authType: 'oauth', oauth: { authorizationUrl: `${base}/authorize`, tokenUrl: `${base}/token`, clientId: 'c' } } }), signedIn],
      [source({ provider: 'google', api: { baseUrl: 'https://gmail.googleapis.com/gmail/v1/', authType: 'oauth', googleService: 'gmail' } }), signedIn],
      [source({ api: { baseUrl: `${base}/api/`, authType: 'bearer' } }), signedIn],
      [source({ type: 'mcp', api: undefined, mcp: { transport: 'http', url: `${base}/mcp`, authType: 'bearer' } }), signedIn],
      [source({ api: { baseUrl: `${base}/api/`, authType: 'oauth' } }), null],
      [source({ api: { baseUrl: `${base}/api/`, authType: 'oauth' } }), { value: 'access', refreshToken: 'refresh' }],
    ];
    for (const [s, credential] of cases) {
      loadSpy?.mockRestore();
      const manager = managerWith(credential);
      expect(await manager.revokeAtServer(s)).toBe(false);
    }
    expect(received).toEqual([]);
  });

  it('sends nothing to a server whose metadata has no revocation_endpoint', async () => {
    const plain = Bun.serve({
      port: 0,
      hostname: '127.0.0.1',
      fetch: (req) => new URL(req.url).pathname === '/.well-known/oauth-authorization-server'
        ? Response.json({ issuer: 'x', authorization_endpoint: 'http://x/authorize', token_endpoint: 'http://x/token' })
        : new Response('not found', { status: 404 }),
    });
    try {
      expect(await managerWith(signedIn).revokeAtServer(source({ api: { baseUrl: `http://127.0.0.1:${plain.port}/api/`, authType: 'oauth' } }))).toBe(false);
    } finally {
      plain.stop(true);
    }
  });

  it('never throws: a refusal from the server or a server that cannot be reached answers false', async () => {
    revokeStatus = 503;
    expect(await managerWith(signedIn).revokeAtServer(source({ api: { baseUrl: `${base}/api/`, authType: 'oauth' } }))).toBe(false);
    expect(received).toHaveLength(1);
    loadSpy?.mockRestore();
    const closed = source({ api: { baseUrl: 'http://127.0.0.1:9/api/', authType: 'oauth', oauth: { authorizationUrl: 'http://127.0.0.1:9/authorize', tokenUrl: 'http://127.0.0.1:9/token', clientId: 'c', revocationUrl: 'http://127.0.0.1:9/revoke' } } });
    expect(await managerWith(signedIn).revokeAtServer(closed)).toBe(false);
  });
});
