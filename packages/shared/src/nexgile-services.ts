/**
 * Nexgile-owned web services used by the desktop app.
 *
 * Every hosted endpoint the app talks to (update feed, version manifests,
 * Slack OAuth relay page, online docs) lives under one Nexgile site so the app
 * has no dependency on the upstream Craft Agents servers. The site is a static
 * host; `scripts/build-nexgile-site.ts` builds its docs and relay pages, and the
 * release pipeline uploads the update feed under `/releases/`.
 *
 * Layout of the site:
 *   /docs/<page>                 Product docs (rendered from apps/electron/resources/docs)
 *   /releases/latest/            electron-updater feed (latest*.yml + installers) and manifest.json (stable channel)
 *   /releases/beta/              The same for the beta channel: the newest release, beta or stable (issue #79)
 *   /releases/<version>/         The same files for one published version (downgrade)
 *   /releases/versions.json      Index of published versions
 *   /auth/callback               Static OAuth relay page (Slack and self-hosted callbacks; see auth/oauth-relay.ts)
 *
 * Override the site for testing or self-hosting with NEXGILE_SITE_URL
 * (e.g. NEXGILE_SITE_URL=http://127.0.0.1:8787). Individual services can be
 * pointed elsewhere with NEXGILE_UPDATE_URL, NEXGILE_DOCS_URL and
 * NEXGILE_OAUTH_RELAY_URL.
 */

/** Default Nexgile site for the desktop app's hosted services. */
export const DEFAULT_NEXGILE_SITE_URL = 'https://code.nexgile.com';

function readEnv(name: string): string | undefined {
  // The renderer bundle has no `process`; it always uses the defaults.
  if (typeof process === 'undefined' || !process.env) return undefined;
  const value = process.env[name];
  return value && value.trim() ? value.trim() : undefined;
}

function stripTrailingSlash(url: string): string {
  return url.replace(/\/+$/, '');
}

/** Base URL of the Nexgile site (no trailing slash). */
export function getNexgileSiteUrl(): string {
  return stripTrailingSlash(readEnv('NEXGILE_SITE_URL') ?? DEFAULT_NEXGILE_SITE_URL);
}

/** Base URL of the release area: `<site>/releases`. */
export function getNexgileReleasesUrl(): string {
  return stripTrailingSlash(readEnv('NEXGILE_UPDATE_URL') ?? `${getNexgileSiteUrl()}/releases`);
}

/** Update channels (issue #79): stable follows /releases/latest/, beta /releases/beta/. */
export type NexgileUpdateChannel = 'stable' | 'beta';

/** Folder of the release area a channel's feed lives in. */
export function updateChannelFolder(channel: NexgileUpdateChannel = 'stable'): string {
  return channel === 'beta' ? 'beta' : 'latest';
}

/** electron-updater generic feed for the newest release of a channel (stable by default). */
export function getNexgileUpdateFeedUrl(channel: NexgileUpdateChannel = 'stable'): string {
  return `${getNexgileReleasesUrl()}/${updateChannelFolder(channel)}`;
}

/** electron-updater generic feed pinned to one published version (used to downgrade). */
export function getNexgileVersionFeedUrl(version: string): string {
  return `${getNexgileReleasesUrl()}/${encodeURIComponent(version.replace(/^v/, ''))}`;
}

/** Index of published versions (JSON: { versions: [{ version, date, notes? }] }). */
export function getNexgileVersionsIndexUrl(): string {
  return `${getNexgileReleasesUrl()}/versions.json`;
}

/** Base URL of the online docs (no trailing slash). */
export function getNexgileDocsUrl(): string {
  return stripTrailingSlash(readEnv('NEXGILE_DOCS_URL') ?? `${getNexgileSiteUrl()}/docs`);
}

/**
 * HTTPS page that relays an OAuth redirect to the app's loopback callback
 * server. Only needed for providers that refuse http://localhost redirect URIs
 * (Slack). Every other provider redirects straight to the loopback server.
 */
export function getNexgileOAuthRelayUrl(): string {
  return stripTrailingSlash(readEnv('NEXGILE_OAUTH_RELAY_URL') ?? `${getNexgileSiteUrl()}/auth/callback`);
}
