import { afterEach, beforeEach, describe, expect, it, mock } from 'bun:test';

import { getOAuthRelayCallbackUrl, decodeOAuthRelayState, isOAuthRelayState } from '../../auth/oauth-relay.ts';

const RELAY_URL = 'https://code.nexgile.com/auth/callback';
import { SourceCredentialManager } from '../credential-manager.ts';
import type { LoadedSource, FolderSourceConfig } from '../types.ts';

function createApiSource(overrides: Partial<FolderSourceConfig> = {}): LoadedSource {
  return {
    config: {
      id: 'test-id',
      slug: 'gmail-test',
      name: 'Gmail Test',
      type: 'api',
      provider: 'google',
      enabled: true,
      api: {
        baseUrl: 'https://gmail.googleapis.com/',
        authType: 'bearer',
        googleService: 'gmail',
        googleOAuthClientId: 'test-client-id',
        googleOAuthClientSecret: 'test-client-secret',
      },
      ...overrides,
    } as FolderSourceConfig,
    guide: null,
    folderPath: '/tmp/test/sources/gmail-test',
    workspaceRootPath: '/tmp/test',
    workspaceId: 'test-workspace',
  };
}

function createMcpSource(overrides: Partial<FolderSourceConfig> = {}): LoadedSource {
  return {
    config: {
      id: 'test-mcp-id',
      slug: 'mcp-test',
      name: 'MCP Test',
      type: 'mcp',
      enabled: true,
      mcp: {
        transport: 'http',
        url: 'https://example.com/mcp',
      },
      ...overrides,
    } as FolderSourceConfig,
    guide: null,
    folderPath: '/tmp/test/sources/mcp-test',
    workspaceRootPath: '/tmp/test',
    workspaceId: 'test-workspace',
  };
}

describe('SourceCredentialManager.prepareOAuth redirect URIs', () => {
  const credManager = new SourceCredentialManager();
  const originalFetch = globalThis.fetch;

  // Every test file shares one process: put the real fetch back so later files
  // (for example the web server tests, which make real HTTP calls) are unaffected.
  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  beforeEach(() => {
    globalThis.fetch = mock((input: string | URL | Request) => {
      const url = typeof input === 'string'
        ? input
        : input instanceof URL
          ? input.toString()
          : input.url;
      if (url === 'https://example.com/.well-known/oauth-authorization-server') {
        return Promise.resolve(Response.json({
          authorization_endpoint: 'https://example.com/oauth/authorize',
          token_endpoint: 'https://example.com/oauth/token',
        }));
      }
      return Promise.resolve(new Response('Not Found', { status: 404 }));
    }) as unknown as typeof fetch;
  });

  it('non-loopback (self-hosted server) Google flows use the Nexgile relay page', async () => {
    const result = await credManager.prepareOAuth(createApiSource(), {
      callbackUrl: 'https://ghalmos.craftdocs-cf-t1.com/api/oauth/callback',
    });

    expect(result.redirectUri).toBe(RELAY_URL);
    expect(result.state).toBeTruthy();

    const authUrl = new URL(result.authUrl);
    expect(authUrl.searchParams.get('redirect_uri')).toBe(RELAY_URL);

    const outerState = authUrl.searchParams.get('state');
    expect(outerState).toBeTruthy();
    expect(isOAuthRelayState(outerState!)).toBe(true);
    expect(decodeOAuthRelayState(outerState!)).toEqual({
      returnTo: 'https://ghalmos.craftdocs-cf-t1.com/api/oauth/callback',
      innerState: result.state,
    });
  });

  it('desktop Google flows redirect straight to the loopback callback, with no relay', async () => {
    const result = await credManager.prepareOAuth(createApiSource(), {
      callbackUrl: 'http://localhost:6477/callback',
    });

    expect(result.redirectUri).toBe('http://localhost:6477/callback');
    const authUrl = new URL(result.authUrl);
    expect(authUrl.searchParams.get('redirect_uri')).toBe('http://localhost:6477/callback');
    expect(authUrl.searchParams.get('state')).toBe(result.state);
    expect(isOAuthRelayState(authUrl.searchParams.get('state')!)).toBe(false);
  });

  it('desktop MCP flows register and use the loopback callback', async () => {
    const result = await credManager.prepareOAuth(createMcpSource(), {
      callbackUrl: 'http://localhost:6477/callback',
    });

    expect(result.redirectUri).toBe('http://localhost:6477/callback');
    const authUrl = new URL(result.authUrl);
    expect(authUrl.searchParams.get('redirect_uri')).toBe('http://localhost:6477/callback');
    expect(authUrl.searchParams.get('state')).toBe(result.state);
  });

  it('non-loopback MCP flows use the Nexgile relay page', async () => {
    const result = await credManager.prepareOAuth(createMcpSource(), {
      callbackUrl: 'https://ghalmos.craftdocs-cf-t1.com/api/oauth/callback',
    });

    expect(result.redirectUri).toBe(RELAY_URL);

    const authUrl = new URL(result.authUrl);
    expect(authUrl.origin + authUrl.pathname).toBe('https://example.com/oauth/authorize');
    expect(authUrl.searchParams.get('redirect_uri')).toBe(RELAY_URL);

    const outerState = authUrl.searchParams.get('state');
    expect(outerState).toBeTruthy();
    expect(isOAuthRelayState(outerState!)).toBe(true);
    expect(decodeOAuthRelayState(outerState!)).toEqual({
      returnTo: 'https://ghalmos.craftdocs-cf-t1.com/api/oauth/callback',
      innerState: result.state,
    });
  });

  it('skips the relay for MCP sources with oauthRelay: false', async () => {
    const result = await credManager.prepareOAuth(
      createMcpSource({ mcp: { transport: 'http', url: 'https://example.com/mcp', oauthRelay: false } }),
      { callbackUrl: 'http://localhost:6477/callback' },
    );

    expect(result.redirectUri).toBe('http://localhost:6477/callback');

    const authUrl = new URL(result.authUrl);
    expect(authUrl.searchParams.get('redirect_uri')).toBe('http://localhost:6477/callback');
    expect(authUrl.searchParams.get('state')).toBe(result.state);
  });

  it('signs Microsoft sources in with their own app registration through the relay', async () => {
    const clientId = '11111111-2222-4333-8444-555555555555';
    const source = createApiSource({
      slug: 'outlook-test',
      provider: 'microsoft',
      api: {
        baseUrl: 'https://graph.microsoft.com/v1.0/',
        authType: 'oauth',
        microsoftService: 'outlook',
        microsoftOAuthClientId: clientId,
        microsoftTenantId: 'contoso.onmicrosoft.com',
      },
    });

    const result = await credManager.prepareOAuth(source, {
      callbackUrl: 'https://webui.example.com/api/oauth/callback',
    });

    expect(result).toMatchObject({
      provider: 'microsoft',
      clientId,
      tokenEndpoint: 'https://login.microsoftonline.com/contoso.onmicrosoft.com/oauth2/v2.0/token',
      redirectUri: RELAY_URL,
    });

    const authUrl = new URL(result.authUrl);
    expect(authUrl.origin + authUrl.pathname)
      .toBe('https://login.microsoftonline.com/contoso.onmicrosoft.com/oauth2/v2.0/authorize');
    expect(authUrl.searchParams.get('client_id')).toBe(clientId);
    expect(authUrl.searchParams.get('redirect_uri')).toBe(RELAY_URL);
    expect(decodeOAuthRelayState(authUrl.searchParams.get('state')!)).toEqual({
      returnTo: 'https://webui.example.com/api/oauth/callback',
      innerState: result.state,
    });
  });

  it('passes mcp.scopes through to the authorization URL', async () => {
    const result = await credManager.prepareOAuth(
      createMcpSource({ mcp: { transport: 'http', url: 'https://example.com/mcp', scopes: ['app:read', 'app:write'] } }),
      { callbackUrl: 'http://localhost:6477/callback' },
    );

    expect(new URL(result.authUrl).searchParams.get('scope')).toBe('app:read app:write');
  });

  it('uses the Nexgile relay, never the upstream Craft relay', () => {
    expect(getOAuthRelayCallbackUrl()).toBe(RELAY_URL);
  });
});
