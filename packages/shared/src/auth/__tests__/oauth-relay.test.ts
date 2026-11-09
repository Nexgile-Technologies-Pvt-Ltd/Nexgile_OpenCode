import { describe, expect, it } from 'bun:test';

import {
  getOAuthRelayCallbackUrl,
  isLoopbackCallbackUrl,
  loopbackCallbackPort,
  resolveOAuthRelayRedirect,
  decodeOAuthRelayState,
  encodeOAuthRelayState,
  isOAuthRelayState,
  wrapPreparedOAuthFlowForRelay,
} from '../oauth-relay.ts';
import type { PreparedOAuthFlow } from '../oauth-flow-types.ts';

describe('oauth relay state', () => {
  it('round-trips the relay callback target and inner state', () => {
    const encoded = encodeOAuthRelayState(
      'https://ghalmos.craftdocs-cf-t1.com/api/oauth/callback',
      'inner-state-123',
    );

    expect(isOAuthRelayState(encoded)).toBe(true);
    expect(decodeOAuthRelayState(encoded)).toEqual({
      returnTo: 'https://ghalmos.craftdocs-cf-t1.com/api/oauth/callback',
      innerState: 'inner-state-123',
    });
  });

  it('rejects malformed relay state', () => {
    expect(() => decodeOAuthRelayState('ca1.not-valid-base64')).toThrow('Invalid OAuth relay state');
  });
});

describe('wrapPreparedOAuthFlowForRelay', () => {
  it('keeps the inner flow state but rewrites auth URL state and redirect_uri', () => {
    const prepared: PreparedOAuthFlow = {
      authUrl: 'https://accounts.google.com/o/oauth2/v2/auth?client_id=test-client&redirect_uri=https%3A%2F%2Fold.example%2Fcallback&response_type=code&state=inner-state-123',
      state: 'inner-state-123',
      codeVerifier: 'verifier',
      tokenEndpoint: 'https://oauth2.googleapis.com/token',
      clientId: 'test-client',
      clientSecret: 'test-secret',
      redirectUri: 'https://old.example/callback',
      provider: 'google',
    };

    const wrapped = wrapPreparedOAuthFlowForRelay(
      prepared,
      'https://ghalmos.craftdocs-cf-t1.com/api/oauth/callback',
    );

    expect(wrapped.state).toBe('inner-state-123');
    expect(wrapped.redirectUri).toBe(getOAuthRelayCallbackUrl());

    const authUrl = new URL(wrapped.authUrl);
    expect(authUrl.searchParams.get('redirect_uri')).toBe(getOAuthRelayCallbackUrl());

    const outerState = authUrl.searchParams.get('state');
    expect(outerState).toBeTruthy();
    expect(outerState).not.toBe('inner-state-123');
    expect(isOAuthRelayState(outerState!)).toBe(true);
    expect(decodeOAuthRelayState(outerState!)).toEqual({
      returnTo: 'https://ghalmos.craftdocs-cf-t1.com/api/oauth/callback',
      innerState: 'inner-state-123',
    });
  });
});

describe('Nexgile relay endpoint', () => {
  it('is the Nexgile relay page, never the upstream Craft relay', () => {
    expect(getOAuthRelayCallbackUrl()).toBe('https://code.nexgile.com/auth/callback');
    expect(getOAuthRelayCallbackUrl()).not.toContain('thecraftagents.com');
  });

  it('follows NEXGILE_OAUTH_RELAY_URL', () => {
    process.env.NEXGILE_OAUTH_RELAY_URL = 'https://relay.example.test/cb/';
    try {
      expect(getOAuthRelayCallbackUrl()).toBe('https://relay.example.test/cb');
    } finally {
      delete process.env.NEXGILE_OAUTH_RELAY_URL;
    }
  });
});

describe('loopback callback detection', () => {
  it('recognises the desktop callback server', () => {
    expect(isLoopbackCallbackUrl('http://localhost:6477/callback')).toBe(true);
    expect(isLoopbackCallbackUrl('http://127.0.0.1:8914/callback')).toBe(true);
    expect(isLoopbackCallbackUrl('http://[::1]:8914/callback')).toBe(true);
    expect(isLoopbackCallbackUrl('https://localhost:6477/callback')).toBe(false);
    expect(isLoopbackCallbackUrl('http://localhost/callback')).toBe(false);
    expect(isLoopbackCallbackUrl('http://localhost.evil.com:6477/callback')).toBe(false);
    expect(isLoopbackCallbackUrl('https://ghalmos.craftdocs-cf-t1.com/api/oauth/callback')).toBe(false);
    expect(isLoopbackCallbackUrl(undefined)).toBe(false);
    expect(loopbackCallbackPort('http://localhost:6477/callback')).toBe(6477);
    expect(loopbackCallbackPort('http://localhost:6477/oauth/callback')).toBeUndefined();
    expect(loopbackCallbackPort('http://localhost:80/callback')).toBeUndefined();
  });
});

describe('resolveOAuthRelayRedirect (the relay page)', () => {
  it('forwards ?port= requests to the desktop callback server with every other parameter', () => {
    expect(resolveOAuthRelayRedirect('?port=6477&code=abc&state=s1'))
      .toBe('http://localhost:6477/callback?code=abc&state=s1');
    expect(resolveOAuthRelayRedirect('?port=6477&error=access_denied&state=s1'))
      .toBe('http://localhost:6477/callback?error=access_denied&state=s1');
  });

  it('rejects ports outside the unprivileged range or that are not plain numbers', () => {
    for (const port of ['80', '70000', '6477.5', '6477@evil.com', '', 'abc']) {
      expect(resolveOAuthRelayRedirect(`?port=${encodeURIComponent(port)}&code=x`)).toBeNull();
    }
  });

  it('unwraps a state envelope to its return target with the inner state', () => {
    const state = encodeOAuthRelayState('https://server.example/api/oauth/callback', 'inner-1');
    expect(resolveOAuthRelayRedirect(`?code=abc&state=${state}`))
      .toBe('https://server.example/api/oauth/callback?code=abc&state=inner-1');
    const loopback = encodeOAuthRelayState('http://localhost:6477/callback', 'inner-2');
    expect(resolveOAuthRelayRedirect(`?code=abc&state=${loopback}`))
      .toBe('http://localhost:6477/callback?code=abc&state=inner-2');
  });

  it('refuses insecure or malformed targets and unknown requests', () => {
    const http = encodeOAuthRelayState('http://evil.example/steal', 'inner');
    expect(resolveOAuthRelayRedirect(`?code=abc&state=${http}`)).toBeNull();
    const js = encodeOAuthRelayState('javascript:alert(1)', 'inner');
    expect(resolveOAuthRelayRedirect(`?code=abc&state=${js}`)).toBeNull();
    const creds = encodeOAuthRelayState('https://user:pw@server.example/cb', 'inner');
    expect(resolveOAuthRelayRedirect(`?code=abc&state=${creds}`)).toBeNull();
    expect(resolveOAuthRelayRedirect('?code=abc&state=plain-state')).toBeNull();
    expect(resolveOAuthRelayRedirect('?code=abc&state=ca1.garbage')).toBeNull();
    expect(resolveOAuthRelayRedirect('')).toBeNull();
  });
});
