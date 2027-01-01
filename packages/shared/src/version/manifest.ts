import { debug } from "../utils/debug";
import {
  getNexgileReleasesUrl,
  getNexgileVersionsIndexUrl,
} from "../nexgile-services";

/**
 * Version manifests come from the Nexgile release area
 * (https://code.nexgile.com/releases, see nexgile-services.ts):
 *   /releases/latest/manifest.json      newest stable release
 *   /releases/beta/manifest.json        newest release of the beta channel (issue #79)
 *   /releases/<version>/manifest.json   one published release
 *   /releases/versions.json             every published release (for downgrades)
 */

export function getManifestUrl(version: string): string {
  const segment = version === 'latest' ? 'latest' : encodeURIComponent(version.replace(/^v/, ''));
  return `${getNexgileReleasesUrl()}/${segment}/manifest.json`;
}

export async function getLatestVersion(): Promise<string | null> {
    try {
      const response = await fetch(getManifestUrl('latest'));
      if (!response.ok) {
        debug(`[manifest] Latest manifest request failed: ${response.status}`);
        return null;
      }
      const data = await response.json();
      const version = (data as { version?: string }).version;
      if (typeof version !== 'string') {
        debug('[manifest] Latest version is not a valid string');
        return null;
      }
      return version;
    } catch (error) {
      debug(`[manifest] Failed to get latest version: ${error}`);
    }
    return null;
}

export async function getManifest(version: string): Promise<VersionManifest | null> {
    try {
        const url = getManifestUrl(version);
        debug(`[manifest] Getting manifest for version: ${url}`);
        const response = await fetch(url);
        if (!response.ok) {
          debug(`[manifest] Manifest request failed: ${response.status}`);
          return null;
        }
        const data = await response.json();
        return data as VersionManifest;
    } catch (error) {
        debug(`[manifest] Failed to get manifest: ${error}`);
    }
    return null;
}

/** One entry of /releases/versions.json */
export interface PublishedVersion {
  version: string;
  /** ISO date the release was published */
  date?: string;
  /** Short release summary */
  notes?: string;
  /** Set for releases published to the beta channel only (issue #79); absent = stable */
  channel?: 'beta';
}

const SEMVER = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/;

/**
 * Compare two semver strings (Semantic Versioning 2.0.0 precedence): a prerelease sorts before its release, and
 * prerelease identifiers compare one by one, numbers as numbers (`1.0.0-rc.9` < `1.0.0-rc.10`, DSK-04).
 */
export function compareVersions(a: string, b: string): number {
  const split = (v: string) => {
    const dash = v.indexOf('-');
    return dash < 0 ? [v, undefined] as const : [v.slice(0, dash), v.slice(dash + 1)] as const;
  };
  const [coreA, preA] = split(a);
  const [coreB, preB] = split(b);
  const partsA = coreA.split('.').map(Number);
  const partsB = coreB.split('.').map(Number);
  for (let i = 0; i < 3; i++) {
    const diff = (partsA[i] ?? 0) - (partsB[i] ?? 0);
    if (diff !== 0) return diff;
  }
  if (preA === preB) return 0;
  if (preA === undefined) return 1;
  if (preB === undefined) return -1;
  const idsA = preA.split('.');
  const idsB = preB.split('.');
  for (let i = 0; i < Math.max(idsA.length, idsB.length); i++) {
    const x = idsA[i];
    const y = idsB[i];
    if (x === undefined) return -1;
    if (y === undefined) return 1;
    if (x === y) continue;
    const numX = /^\d+$/.test(x);
    const numY = /^\d+$/.test(y);
    if (numX && numY) return Number(x) - Number(y);
    if (numX) return -1;
    if (numY) return 1;
    return x < y ? -1 : 1;
  }
  return 0;
}

/** Validate and sort (newest first) the entries of a versions.json document. */
export function parseVersionsIndex(data: unknown): PublishedVersion[] {
  const list = Array.isArray(data)
    ? data
    : (data && typeof data === 'object' && Array.isArray((data as { versions?: unknown }).versions))
      ? (data as { versions: unknown[] }).versions
      : [];
  const seen = new Set<string>();
  const versions: PublishedVersion[] = [];
  for (const entry of list) {
    const raw = typeof entry === 'string' ? { version: entry } : entry as Partial<PublishedVersion> | null;
    const version = typeof raw?.version === 'string' ? raw.version.replace(/^v/, '') : '';
    if (!SEMVER.test(version) || seen.has(version)) continue;
    seen.add(version);
    versions.push({
      version,
      ...(typeof raw?.date === 'string' ? { date: raw.date } : {}),
      ...(typeof raw?.notes === 'string' ? { notes: raw.notes } : {}),
      ...(raw?.channel === 'beta' ? { channel: 'beta' as const } : {}),
    });
  }
  return versions.sort((a, b) => compareVersions(b.version, a.version));
}

/** Every release published on the Nexgile release area, newest first. */
export async function listPublishedVersions(): Promise<PublishedVersion[]> {
  const response = await fetch(getNexgileVersionsIndexUrl());
  if (!response.ok) {
    throw new Error(`Could not load the list of releases (HTTP ${response.status})`);
  }
  return parseVersionsIndex(await response.json());
}


export interface BinaryInfo {
  url: string;
  sha256: string;
  size: number;
  filename?: string;
}

export interface VersionManifest {
  version: string;
  build_time: string;
  build_timestamp: number;
  /** What changed, in one line */
  notes?: string;
  binaries: Record<string, BinaryInfo>;
}
