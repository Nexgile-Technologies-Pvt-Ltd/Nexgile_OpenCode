/**
 * Nexgile-owned web services used by the desktop app.
 *
 * Every hosted endpoint the app talks to (update feed, version manifests,
 * Slack OAuth relay page, online docs) lives under one Nexgile site so the app
 * has no dependency on the upstream Craft Agents servers. The site is a static
 * host; `scripts/build-nexgile-site.ts` builds its docs, relay and policy pages, and the
 * release pipeline uploads the update feed under `/releases/`.
 *
 * Layout of the site:
 *   /                            Root page: links to the download page and the docs
 *   /download/                   Download page: the newest release's installers for the visitor's system (DSK-09)
 *   /docs/<page>                 Product docs (rendered from packages/agent-resources/resources/docs)
 *   /releases/latest/            electron-updater feed (latest*.yml + installers) and manifest.json (stable channel)
 *   /releases/beta/              The same for the beta channel: the newest release, beta or stable (issue #79)
 *   /releases/<version>/         The same files for one published version (downgrade)
 *   /releases/versions.json      Index of published versions
 *   /releases/taa/...            The same layout for the TAA edition (PRV-07): latest/, beta/,
 *                                <version>/ and versions.json. A TAA build reads only this tree, so
 *                                an update never turns a TAA install into a standard one.
 *   /auth/callback               Static OAuth relay page (Slack and self-hosted callbacks; see auth/oauth-relay.ts)
 *   /privacy, /security          PRIVACY.md and SECURITY.md (DSK-08); the app's privacy dialog links /privacy
 *   /.well-known/security.txt    RFC 9116, pointing at /security (written once SECURITY.md names a contact)
 *
 * Override the site for testing or self-hosting with NEXGILE_SITE_URL
 * (e.g. NEXGILE_SITE_URL=http://127.0.0.1:8787). Individual services can be
 * pointed elsewhere with NEXGILE_UPDATE_URL, NEXGILE_DOCS_URL and
 * NEXGILE_OAUTH_RELAY_URL. In every build an override is used only when it is
 * an https: URL, or http: to this computer (127.0.0.1, localhost, [::1]) for
 * tests; anything else is ignored and the default host is used (DSK-15), so an
 * environment variable cannot point an installed app's updates, docs or OAuth
 * relay at an unencrypted server.
 */

import { NEXGILE_EDITION, type NexgileEdition } from './config/taa.ts';

/** Default Nexgile site for the desktop app's hosted services. */
export const DEFAULT_NEXGILE_SITE_URL = 'https://code.nexgile.com';

function readEnv(name: string): string | undefined {
  // The renderer bundle has no `process`; it always uses the defaults.
  if (typeof process === 'undefined' || !process.env) return undefined;
  const value = process.env[name];
  return value && value.trim() ? value.trim() : undefined;
}

/** The environment variables that move one of the app's hosted services (DSK-15). */
export const SERVICE_URL_ENV_NAMES = ['NEXGILE_SITE_URL', 'NEXGILE_UPDATE_URL', 'NEXGILE_DOCS_URL', 'NEXGILE_OAUTH_RELAY_URL'] as const;
export type ServiceUrlEnvName = (typeof SERVICE_URL_ENV_NAMES)[number];

/** Hosts an http: override may name: this computer only (the end-to-end tests' local servers). */
const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '[::1]']);

/** True for an https: URL, or an http: URL whose host is 127.0.0.1, localhost or [::1]. */
export function isAllowedServiceUrl(value: string): boolean {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return false;
  }
  if (url.protocol === 'https:') return true;
  return url.protocol === 'http:' && LOOPBACK_HOSTS.has(url.hostname.toLowerCase());
}

/**
 * A service URL override from the environment, or undefined (the default host is then used) when it is unset, empty
 * or not allowed (`isAllowedServiceUrl`).
 */
export function readServiceUrlEnv(name: ServiceUrlEnvName): string | undefined {
  const value = readEnv(name);
  return value !== undefined && isAllowedServiceUrl(value) ? value : undefined;
}

/** The overrides that are set but ignored, by name only (the values may hold a query or credentials). */
export function ignoredServiceUrlOverrides(): ServiceUrlEnvName[] {
  return SERVICE_URL_ENV_NAMES.filter(name => readEnv(name) !== undefined && readServiceUrlEnv(name) === undefined);
}

function stripTrailingSlash(url: string): string {
  return url.replace(/\/+$/, '');
}

/** Base URL of the Nexgile site (no trailing slash). */
export function getNexgileSiteUrl(): string {
  return stripTrailingSlash(readServiceUrlEnv('NEXGILE_SITE_URL') ?? DEFAULT_NEXGILE_SITE_URL);
}

/**
 * Folder of an edition's release tree on the site (PRV-07): `releases` for the standard
 * edition, `releases/taa` for the TAA edition. The edition is the build's, never the
 * environment's (`config/taa.ts`).
 */
export function editionReleasesFolder(edition: NexgileEdition = NEXGILE_EDITION): string {
  return edition === 'taa' ? 'releases/taa' : 'releases';
}

/**
 * Base URL of the release area: `<site>/releases` (`<site>/releases/taa` in a TAA build).
 * NEXGILE_UPDATE_URL replaces `<site>/releases`; a TAA build still adds `/taa` to it, so no
 * environment variable can point it at the standard tree.
 */
export function getNexgileReleasesUrl(edition: NexgileEdition = NEXGILE_EDITION): string {
  const base = stripTrailingSlash(readServiceUrlEnv('NEXGILE_UPDATE_URL') ?? `${getNexgileSiteUrl()}/releases`);
  return edition === 'taa' ? `${base}/taa` : base;
}

/** The systems that the terminal program is built for (CLI-1, docs/terminal/README.md). */
export const TERMINAL_SYSTEMS = ['linux', 'macos', 'windows'] as const;
export type TerminalSystem = (typeof TERMINAL_SYSTEMS)[number];

/** What somebody types to install the terminal program: the script of the site, which checks the file that it fetches. */
export function terminalInstallCommand(system: TerminalSystem): string {
  const site = getNexgileSiteUrl();
  return system === 'windows' ? `irm ${site}/install-terminal.ps1 | iex` : `curl -fsSL ${site}/install-terminal.sh | sh`;
}

/** Update channels (issue #79): stable follows /releases/latest/, beta /releases/beta/. */
export type NexgileUpdateChannel = 'stable' | 'beta';

/** Folder of the release area a channel's feed lives in. */
export function updateChannelFolder(channel: NexgileUpdateChannel = 'stable'): string {
  return channel === 'beta' ? 'beta' : 'latest';
}

/** electron-updater generic feed for the newest release of a channel (stable by default). */
export function getNexgileUpdateFeedUrl(channel: NexgileUpdateChannel = 'stable', edition: NexgileEdition = NEXGILE_EDITION): string {
  return `${getNexgileReleasesUrl(edition)}/${updateChannelFolder(channel)}`;
}

/** electron-updater generic feed pinned to one published version (used to downgrade). */
export function getNexgileVersionFeedUrl(version: string, edition: NexgileEdition = NEXGILE_EDITION): string {
  return `${getNexgileReleasesUrl(edition)}/${encodeURIComponent(version.replace(/^v/, ''))}`;
}

/** Index of published versions (JSON: { versions: [{ version, date, notes? }] }). */
export function getNexgileVersionsIndexUrl(edition: NexgileEdition = NEXGILE_EDITION): string {
  return `${getNexgileReleasesUrl(edition)}/versions.json`;
}

/**
 * The download page (DSK-09). It lists the standard edition's releases only: a TAA build has no download page
 * (PRV-07, its installers are under releases/taa/).
 */
export function getNexgileDownloadUrl(): string {
  return `${getNexgileSiteUrl()}/download/`;
}

/** Base URL of the online docs (no trailing slash). */
export function getNexgileDocsUrl(): string {
  return stripTrailingSlash(readServiceUrlEnv('NEXGILE_DOCS_URL') ?? `${getNexgileSiteUrl()}/docs`);
}

/**
 * HTTPS page that relays an OAuth redirect to the app's loopback callback
 * server. Only needed for providers that refuse http://localhost redirect URIs
 * (Slack). Every other provider redirects straight to the loopback server.
 */
export function getNexgileOAuthRelayUrl(): string {
  return stripTrailingSlash(readServiceUrlEnv('NEXGILE_OAUTH_RELAY_URL') ?? `${getNexgileSiteUrl()}/auth/callback`);
}
