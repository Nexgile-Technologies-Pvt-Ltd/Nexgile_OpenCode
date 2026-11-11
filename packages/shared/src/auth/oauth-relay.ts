import type { PreparedOAuthFlow } from './oauth-flow-types.ts';
import { getNexgileOAuthRelayUrl } from '../nexgile-services.ts';

/**
 * OAuth redirects in the desktop app go straight to the app's loopback callback
 * server (`http://localhost:<port>/callback`); nothing hosted is involved.
 *
 * The Nexgile relay page (`https://code.nexgile.com/auth/callback`, built by
 * scripts/build-nexgile-site.ts) is only for redirects a provider will not send
 * to localhost:
 *   - `?port=<n>`: Slack, which requires HTTPS redirect URIs. The page forwards
 *     the query to `http://localhost:<n>/callback`.
 *   - a `ca1.` state envelope: a non-loopback callback target (a self-hosted
 *     server). The page forwards to the target in the envelope.
 * See resolveOAuthRelayRedirect for the exact rules the page applies.
 */
export function getOAuthRelayCallbackUrl(): string {
  return getNexgileOAuthRelayUrl();
}

/** Relay redirect URI that forwards to the desktop callback server on `port` (Slack). */
export function oauthRelayRedirectUriForPort(port: number): string {
  return `${getOAuthRelayCallbackUrl()}?port=${port}`;
}

/** True for `http://localhost|127.0.0.1|[::1]:<port>/...`, the desktop callback server. */
export function isLoopbackCallbackUrl(value: string | undefined): boolean {
  if (!value) return false;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return false;
  }
  const loopback = url.hostname === 'localhost' || url.hostname === '127.0.0.1' || url.hostname === '[::1]';
  return url.protocol === 'http:' && loopback && !!url.port;
}

/**
 * Port of a loopback callback target `http://localhost:<port>/callback` that the
 * relay's `?port=` mode can serve, or undefined.
 */
export function loopbackCallbackPort(returnTo: string | undefined): number | undefined {
  if (!returnTo || !isLoopbackCallbackUrl(returnTo)) return undefined;
  const url = new URL(returnTo);
  if (url.pathname !== '/callback') return undefined;
  const port = Number(url.port);
  return Number.isInteger(port) && port >= 1024 && port <= 65535 ? port : undefined;
}
const OAUTH_RELAY_STATE_PREFIX = 'ca1.';
const OAUTH_RELAY_STATE_VERSION = 1;

interface OAuthRelayStateEnvelope {
  v: number;
  r: string;
  s: string;
}

export interface OAuthRelayState {
  returnTo: string;
  innerState: string;
}

function toBase64Url(value: string): string {
  const bytes = new TextEncoder().encode(value);
  let binary = '';
  for (const byte of bytes) {
    binary += String.fromCharCode(byte);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function fromBase64Url(value: string): string {
  const normalized = value.replace(/-/g, '+').replace(/_/g, '/');
  const padded = normalized + '='.repeat((4 - (normalized.length % 4 || 4)) % 4);
  const binary = atob(padded);
  const bytes = Uint8Array.from(binary, (char) => char.charCodeAt(0));
  return new TextDecoder().decode(bytes);
}

export function isOAuthRelayState(value: string): boolean {
  return value.startsWith(OAUTH_RELAY_STATE_PREFIX);
}

export function encodeOAuthRelayState(returnTo: string, innerState: string): string {
  const envelope: OAuthRelayStateEnvelope = {
    v: OAUTH_RELAY_STATE_VERSION,
    r: returnTo,
    s: innerState,
  };
  return `${OAUTH_RELAY_STATE_PREFIX}${toBase64Url(JSON.stringify(envelope))}`;
}

export function decodeOAuthRelayState(value: string): OAuthRelayState {
  if (!isOAuthRelayState(value)) {
    throw new Error('State does not use the OAuth relay envelope');
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(fromBase64Url(value.slice(OAUTH_RELAY_STATE_PREFIX.length)));
  } catch {
    throw new Error('Invalid OAuth relay state');
  }

  if (
    !parsed ||
    typeof parsed !== 'object' ||
    !('v' in parsed) || parsed.v !== OAUTH_RELAY_STATE_VERSION ||
    !('r' in parsed) || typeof parsed.r !== 'string' || parsed.r.length === 0 ||
    !('s' in parsed) || typeof parsed.s !== 'string' || parsed.s.length === 0
  ) {
    throw new Error('Invalid OAuth relay state');
  }

  return {
    returnTo: parsed.r,
    innerState: parsed.s,
  };
}

export function wrapPreparedOAuthFlowForRelay(
  prepared: PreparedOAuthFlow,
  returnTo: string,
): PreparedOAuthFlow {
  const relayUrl = getOAuthRelayCallbackUrl();
  const authUrl = new URL(prepared.authUrl);
  authUrl.searchParams.set('redirect_uri', relayUrl);
  authUrl.searchParams.set('state', encodeOAuthRelayState(returnTo, prepared.state));

  return {
    ...prepared,
    authUrl: authUrl.toString(),
    redirectUri: relayUrl,
  };
}

/**
 * Where the relay page sends the browser for a given query string (`location.search`),
 * or null when the request is not one it serves. This function is bundled into the
 * static relay page, so the page and the app share one implementation.
 *
 * - `port=<1024..65535>`: forward every other parameter to `http://localhost:<port>/callback`.
 * - `state=ca1.<envelope>`: forward to the envelope's return target with the inner state.
 *   The target must be HTTPS, or HTTP on a loopback host.
 */
export function resolveOAuthRelayRedirect(search: string): string | null {
  const params = new URLSearchParams(search);
  const portParam = params.get('port');
  if (portParam !== null) {
    if (!/^\d{4,5}$/.test(portParam)) return null;
    const port = Number(portParam);
    if (port < 1024 || port > 65535) return null;
    params.delete('port');
    const query = params.toString();
    return `http://localhost:${port}/callback${query ? `?${query}` : ''}`;
  }

  const state = params.get('state');
  if (!state || !isOAuthRelayState(state)) return null;
  let decoded: OAuthRelayState;
  try {
    decoded = decodeOAuthRelayState(state);
  } catch {
    return null;
  }
  let target: URL;
  try {
    target = new URL(decoded.returnTo);
  } catch {
    return null;
  }
  const secure = target.protocol === 'https:' || (target.protocol === 'http:' && isLoopbackCallbackUrl(target.toString()));
  if (!secure || target.username || target.password) return null;
  params.set('state', decoded.innerState);
  for (const [key, value] of params) target.searchParams.set(key, value);
  return target.toString();
}
