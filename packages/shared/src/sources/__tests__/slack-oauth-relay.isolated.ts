// Slack reads its client id at module load, so configure it before anything
// imports the Slack module. `.isolated.ts`: the root test script runs this file
// in its own process, because a shared module cache from another test file
// would already hold an unconfigured Slack module.
process.env.SLACK_OAUTH_CLIENT_ID = 'slack-test-client';
process.env.SLACK_OAUTH_CLIENT_SECRET = 'slack-test-secret';
process.env.MICROSOFT_OAUTH_CLIENT_ID = 'microsoft-test-client';

import { describe, expect, it } from 'bun:test';
import { isOAuthRelayState, decodeOAuthRelayState } from '../../auth/oauth-relay.ts';

const RELAY_URL = 'https://code.nexgile.com/auth/callback';
import type { LoadedSource, FolderSourceConfig } from '../types.ts';

const { SourceCredentialManager } = await import('../credential-manager.ts');
const { slackRelayPortForReturnTo, slackRelayRedirectUri } = await import('../../auth/slack-oauth.ts');

function createSlackSource(): LoadedSource {
  return {
    config: {
      id: 'slack-id',
      slug: 'slack',
      name: 'Slack',
      type: 'api',
      provider: 'slack',
      enabled: true,
      api: {
        baseUrl: 'https://slack.com/api/',
        authType: 'oauth',
      },
    } as FolderSourceConfig,
    guide: null,
    folderPath: '/tmp/test/sources/slack',
    workspaceRootPath: '/tmp/test',
    workspaceId: 'test-workspace',
  };
}

// Slack refuses http://localhost redirect URIs, so desktop Slack sign-in goes
// through the Nexgile relay page's ?port= mode, which forwards to the loopback
// callback server. Slack's state must pass through untouched (no envelope).
describe('slackRelayPortForReturnTo', () => {
  it('accepts the desktop callback server target', () => {
    expect(slackRelayPortForReturnTo('http://localhost:6477/callback')).toBe(6477);
    expect(slackRelayPortForReturnTo('http://127.0.0.1:8914/callback')).toBe(8914);
  });

  it('rejects targets the legacy relay cannot serve', () => {
    expect(slackRelayPortForReturnTo('https://ghalmos.craftdocs-cf-t1.com/api/oauth/callback')).toBeUndefined();
    expect(slackRelayPortForReturnTo('http://localhost:6477/oauth/callback')).toBeUndefined();
    expect(slackRelayPortForReturnTo('http://localhost/callback')).toBeUndefined();
    expect(slackRelayPortForReturnTo('http://localhost:80/callback')).toBeUndefined();
    expect(slackRelayPortForReturnTo('https://localhost:6477/callback')).toBeUndefined();
    expect(slackRelayPortForReturnTo('not a url')).toBeUndefined();
    expect(slackRelayPortForReturnTo(undefined)).toBeUndefined();
  });

  it('builds the registered relay redirect for a port', () => {
    expect(slackRelayRedirectUri(6477)).toBe(`${RELAY_URL}?port=6477`);
  });
});

describe('SourceCredentialManager.prepareOAuth for Slack', () => {
  const credManager = new SourceCredentialManager();

  it('desktop flows use the Nexgile relay page ?port= mode and no relay envelope', async () => {
    const result = await credManager.prepareOAuth(createSlackSource(), {
      callbackUrl: 'http://localhost:6477/callback',
    });

    expect(result.provider).toBe('slack');
    expect(result.redirectUri).toBe(`${RELAY_URL}?port=6477`);

    const authUrl = new URL(result.authUrl);
    expect(authUrl.origin + authUrl.pathname).toBe('https://slack.com/oauth/v2/authorize');
    expect(authUrl.searchParams.get('redirect_uri')).toBe(`${RELAY_URL}?port=6477`);
    expect(authUrl.searchParams.get('client_id')).toBe('slack-test-client');
    // The worker forwards Slack's state untouched, so it must be the inner state itself.
    expect(authUrl.searchParams.get('state')).toBe(result.state);
    expect(isOAuthRelayState(result.state)).toBe(false);
  });

  it('desktop flows started with a callback port behave the same way', async () => {
    const result = await credManager.prepareOAuth(createSlackSource(), { callbackPort: 6480 });
    expect(result.redirectUri).toBe(`${RELAY_URL}?port=6480`);
  });

  it('non-loopback (self-hosted server) flows use the relay envelope', async () => {
    const returnTo = 'https://ghalmos.craftdocs-cf-t1.com/api/oauth/callback';
    const result = await credManager.prepareOAuth(createSlackSource(), { callbackUrl: returnTo });

    expect(result.redirectUri).toBe(RELAY_URL);
    const authUrl = new URL(result.authUrl);
    expect(authUrl.searchParams.get('redirect_uri')).toBe(RELAY_URL);
    const outerState = authUrl.searchParams.get('state')!;
    expect(isOAuthRelayState(outerState)).toBe(true);
    expect(decodeOAuthRelayState(outerState)).toEqual({ returnTo, innerState: result.state });
  });
});

describe('SourceCredentialManager.prepareOAuth for Microsoft', () => {
  const credManager = new SourceCredentialManager();

  it('desktop flows redirect straight to the loopback callback (no relay)', async () => {
    const source = createSlackSource();
    source.config = {
      ...source.config,
      slug: 'outlook',
      provider: 'microsoft',
      api: { baseUrl: 'https://graph.microsoft.com/v1.0/me/messages', authType: 'oauth', microsoftService: 'outlook' },
    } as FolderSourceConfig;
    const result = await credManager.prepareOAuth(source, { callbackUrl: 'http://localhost:6477/callback' });

    expect(result.provider).toBe('microsoft');
    expect(result.redirectUri).toBe('http://localhost:6477/callback');
    const authUrl = new URL(result.authUrl);
    expect(authUrl.searchParams.get('redirect_uri')).toBe('http://localhost:6477/callback');
    expect(authUrl.searchParams.get('client_id')).toBe('microsoft-test-client');
    expect(authUrl.searchParams.get('state')).toBe(result.state);
  });
});
