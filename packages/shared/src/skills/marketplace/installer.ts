/**
 * Install, update and uninstall marketplace skills, and Add from GitHub URL (SKL-03, #180). Node-only.
 *
 * Ported from the Coding Agent's `services/skills/marketplace/{installer,installed}.ts` (f23a485).
 * Invariants:
 * - Every folder the marketplace writes carries `.nexgile-skill.json` (provenance: catalog
 *   key, GitHub location, commit, folder tree sha, sha256 of every file). Only a folder
 *   with that marker is ever updated or removed: a skill installed another way (by hand,
 *   from a folder, Git or zip, a plugin) is a `conflict`, never overwritten.
 * - Nothing lands in a skills folder until every file is downloaded and checked (the
 *   preview's temporary folder, SKL-02) and copied to a staging folder beside it; the
 *   finished folder is then moved in with a rename.
 * - Install writes exactly what was previewed (the pinned commit).
 * - Update and uninstall refuse to discard local edits (`modified_locally`) unless forced.
 *
 * Scopes: Global = `~/.agents/skills/<name>`, Project = `<project>/.agents/skills/<name>`
 * (a trusted folder only), the folders the skill loader reads (NAM-06 may rename them).
 */

import { createHash, randomBytes } from 'crypto';
import { type Dirent, cpSync, existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, readlinkSync, renameSync, rmSync, rmdirSync, writeFileSync } from 'fs';
import { dirname, join, resolve } from 'path';
import { isFolderTrusted } from '../../config/trusted-folders.ts';
import { GLOBAL_AGENT_SKILLS_DIR, PROJECT_AGENT_SKILLS_DIR, invalidateSkillsCache } from '../storage.ts';
import { skillLocationKey } from './catalogs.ts';
import { SOURCE_NAMES } from './types.ts';
import {
  GitHubError,
  fetchRawFile,
  getFolderTreeSha,
  githubTreeUrl,
  parseGitHubUrl,
  resolveCommitSha,
  toCatalogId,
  type GitHubRequestOptions,
} from './github.ts';
import {
  getMarketplaceSkill,
  getPinnedPreview,
  marketplaceFailure,
  pinSkill,
  rememberMarketplaceSkills,
  toMarketplaceError,
  type PinnedPreview,
  type ResolvePreviewOptions,
} from './preview.ts';
import type {
  MarketplaceInstallScope,
  MarketplaceInstallState,
  MarketplaceSkill,
  SkillInstallRequest,
  SkillInstallResult,
  SkillResolveUrlResult,
  SkillsCatalogSourceId,
} from './types.ts';
import { MARKER_FILE, parseSkillMd } from './validate.ts';
import { SKILL_NAME_MAX, SKILL_NAME_PATTERN } from '../settings-view.ts';

// ============================================================
// Markers
// ============================================================

export interface SkillMarker {
  version: 1;
  /** `github:<owner>/<repo>/<path>` */
  installKey: string;
  /** The catalog key it was installed from (`anthropic/skills/pdf`, `github-url/...`) */
  key: string;
  /** Installed folder name (the SKILL.md name) */
  name: string;
  displayName?: string;
  sourceId: SkillsCatalogSourceId;
  /** The skill's GitHub folder link, as the catalog gave it */
  location: string;
  /** `owner/repo` */
  repo: string;
  /** Folder inside the repository ("" for a repo-root skill) */
  path: string;
  ref?: string;
  commitSha: string;
  /** Git tree sha of the folder at `commitSha`, compared for update checks */
  treeSha: string;
  /** ISO time of the install or the last update */
  installedAt: string;
  /** sha256 of every file written, by path relative to the skill folder */
  files: Record<string, string>;
}

const SOURCE_IDS = new Set<SkillsCatalogSourceId>(['anthropic', 'vercel', 'smithery', 'github', 'github-url']);

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

/** A v1 marker, or undefined for anything else */
export function parseMarker(value: unknown): SkillMarker | undefined {
  if (!isRecord(value) || value.version !== 1) return undefined;
  for (const key of ['installKey', 'key', 'name', 'location', 'repo', 'commitSha', 'treeSha', 'installedAt'] as const) {
    if (typeof value[key] !== 'string' || value[key] === '') return undefined;
  }
  if (typeof value.path !== 'string') return undefined;
  if (value.ref !== undefined && typeof value.ref !== 'string') return undefined;
  if (!SOURCE_IDS.has(value.sourceId as SkillsCatalogSourceId)) return undefined;
  if (!isRecord(value.files) || !Object.values(value.files).every(hash => typeof hash === 'string')) return undefined;
  return {
    version: 1,
    installKey: value.installKey as string,
    key: value.key as string,
    name: value.name as string,
    ...(typeof value.displayName === 'string' ? { displayName: value.displayName } : {}),
    sourceId: value.sourceId as SkillsCatalogSourceId,
    location: value.location as string,
    repo: value.repo as string,
    path: value.path,
    ...(typeof value.ref === 'string' ? { ref: value.ref } : {}),
    commitSha: value.commitSha as string,
    treeSha: value.treeSha as string,
    installedAt: value.installedAt as string,
    files: { ...(value.files as Record<string, string>) },
  };
}

/** The marker inside `dir`, or undefined when there is none or it is unreadable */
export function readMarker(dir: string): SkillMarker | undefined {
  const file = join(dir, MARKER_FILE);
  try {
    if (!lstatSync(file).isFile()) return undefined;
    return parseMarker(JSON.parse(readFileSync(file, 'utf-8')));
  } catch {
    return undefined;
  }
}

function writeMarker(dir: string, marker: SkillMarker): void {
  writeFileSync(join(dir, MARKER_FILE), `${JSON.stringify(marker, null, 2)}\n`, { flag: 'wx' });
}

function sha256(content: Buffer | string): string {
  return createHash('sha256').update(content).digest('hex');
}

/**
 * sha256 of every entry under `dir` by forward-slash path, the root marker left out.
 * Symlinks are recorded by their target, so adding or retargeting one counts as a change.
 */
export function hashFolder(dir: string): Record<string, string> {
  const result: Record<string, string> = {};
  const walk = (absDir: string, relDir: string) => {
    for (const entry of readdirSync(absDir, { withFileTypes: true })) {
      const rel = relDir ? `${relDir}/${entry.name}` : entry.name;
      const abs = join(absDir, entry.name);
      if (rel === MARKER_FILE) continue;
      if (entry.isSymbolicLink()) result[rel] = sha256(`symlink:${(() => { try { return readlinkSync(abs); } catch { return ''; } })()}`);
      else if (entry.isDirectory()) walk(abs, rel);
      else if (entry.isFile()) result[rel] = sha256(readFileSync(abs));
      else result[rel] = sha256(`special:${rel}`);
    }
  };
  walk(dir, '');
  return result;
}

/** True when any file was changed, added or removed since the marker was written */
export function isModifiedLocally(dir: string, marker: SkillMarker): boolean {
  let current: Record<string, string>;
  try {
    current = hashFolder(dir);
  } catch {
    return true;
  }
  const keys = Object.keys(current);
  if (keys.length !== Object.keys(marker.files).length) return true;
  return keys.some(key => marker.files[key] !== current[key]);
}

// ============================================================
// Where skills go
// ============================================================

export interface InstallerContext extends ResolvePreviewOptions {
  /** The session's folder: the target of a Project install (a trusted folder only) */
  projectRoot?: string;
  /** Tests: the skills folders to use instead of `~/.agents/skills` and `<project>/.agents/skills` */
  skillsDirs?: { global?: string; project?: (projectRoot: string) => string };
  /** Tests: skip the trusted-folder check */
  trustAllFolders?: boolean;
}

/** The skills folder of a scope; throws `unsupported` for a Project install without a trusted folder */
export function marketplaceSkillsDir(scope: MarketplaceInstallScope, ctx: InstallerContext = {}): string {
  if (scope === 'global') return ctx.skillsDirs?.global ?? GLOBAL_AGENT_SKILLS_DIR;
  const root = ctx.projectRoot;
  if (!root || !existsSync(root)) throw marketplaceFailure('unsupported', 'Open a folder in this chat before installing a skill into it.');
  if (!ctx.trustAllFolders && !isFolderTrusted(root)) {
    throw marketplaceFailure('unsupported', 'Skills can only be installed into a trusted folder. Trust this folder first.', { projectRoot: root });
  }
  return ctx.skillsDirs?.project?.(root) ?? join(root, PROJECT_AGENT_SKILLS_DIR);
}

function scopes(ctx: InstallerContext): Array<{ scope: MarketplaceInstallScope; base: string }> {
  const out: Array<{ scope: MarketplaceInstallScope; base: string }> = [{ scope: 'global', base: marketplaceSkillsDir('global', ctx) }];
  try {
    const project = marketplaceSkillsDir('project', ctx);
    if (resolve(project) !== resolve(out[0]!.base)) out.push({ scope: 'project', base: project });
  } catch {
    // No (trusted) project folder: global only
  }
  return out;
}

/** Immediate subfolders of `base` with a valid marker naming that folder */
function scanBase(base: string): Array<{ dir: string; marker: SkillMarker }> {
  let entries: Dirent[];
  try {
    entries = readdirSync(base, { withFileTypes: true });
  } catch {
    return [];
  }
  const found: Array<{ dir: string; marker: SkillMarker }> = [];
  for (const entry of entries) {
    // Real directories only: the marketplace never installs a symlink
    if (!entry.isDirectory()) continue;
    const dir = join(base, entry.name);
    const marker = readMarker(dir);
    if (marker && marker.name === entry.name) found.push({ dir, marker });
  }
  return found;
}

function splitRepo(repo: string): { owner: string; repo: string } | undefined {
  const parts = repo.split('/');
  return parts.length === 2 && parts[0] && parts[1] ? { owner: parts[0], repo: parts[1] } : undefined;
}

/** Every marketplace-installed skill, Global and (with a trusted folder) Project */
export async function listMarketplaceInstalls(ctx: InstallerContext & { checkRemote?: boolean } = {}): Promise<MarketplaceInstallState[]> {
  const remote = new Map<string, Promise<string | undefined>>();
  const remoteTreeSha = (marker: SkillMarker) => {
    const id = `${marker.repo}|${marker.path}|${marker.ref ?? ''}`;
    let pending = remote.get(id);
    if (!pending) {
      pending = (async () => {
        const location = splitRepo(marker.repo);
        if (!location) return undefined;
        try {
          const gh: GitHubRequestOptions = { token: ctx.token, signal: ctx.signal };
          const commit = await resolveCommitSha(location.owner, location.repo, marker.ref, gh);
          return await getFolderTreeSha(location.owner, location.repo, commit, marker.path, gh);
        } catch {
          return undefined;
        }
      })();
      remote.set(id, pending);
    }
    return pending;
  };
  const states: MarketplaceInstallState[] = [];
  for (const { scope, base } of scopes(ctx)) {
    for (const { dir, marker } of scanBase(base)) {
      const state: MarketplaceInstallState = {
        key: marker.key,
        installKey: marker.installKey,
        name: marker.name,
        displayName: marker.displayName ?? marker.name,
        scope,
        sourceId: marker.sourceId,
        location: marker.location,
        skillPath: dir,
        commitSha: marker.commitSha,
        treeSha: marker.treeSha,
        installedAt: marker.installedAt,
        modifiedLocally: isModifiedLocally(dir, marker),
      };
      if (ctx.checkRemote) {
        const latest = await remoteTreeSha(marker);
        if (latest !== undefined) state.updateAvailable = latest !== marker.treeSha;
      }
      states.push(state);
    }
  }
  return states;
}

function findInstalled(installKey: string, scope: MarketplaceInstallScope, ctx: InstallerContext): { dir: string; marker: SkillMarker; base: string } | undefined {
  const base = marketplaceSkillsDir(scope, ctx);
  const found = scanBase(base).find(entry => entry.marker.installKey === installKey);
  return found ? { ...found, base } : undefined;
}

/** A catalog entry rebuilt from a marker, for a skill the loaded catalog does not list */
export function skillFromMarker(marker: SkillMarker): MarketplaceSkill {
  const official = marker.sourceId === 'anthropic' || marker.sourceId === 'vercel';
  return {
    key: marker.key,
    id: marker.key,
    sourceId: marker.sourceId,
    sourceName: SOURCE_NAMES[marker.sourceId],
    tier: official ? 'official' : 'community',
    kind: 'skill',
    name: marker.name,
    displayName: marker.displayName ?? marker.name,
    description: '',
    author: splitRepo(marker.repo)?.owner,
    location: marker.location,
    locationKey: skillLocationKey(marker.location),
  };
}

/**
 * The catalog entry for a key: one a page handed out, else one installed from it (its
 * marker), so an installed skill whose catalog did not load can still be previewed.
 */
export function findMarketplaceSkill(key: string, ctx: InstallerContext = {}): MarketplaceSkill | undefined {
  const known = getMarketplaceSkill(key);
  if (known) return known;
  for (const { base } of scopes(ctx)) {
    const found = scanBase(base).find(entry => entry.marker.key === key);
    if (found) {
      const skill = skillFromMarker(found.marker);
      rememberMarketplaceSkills([skill]);
      return skill;
    }
  }
  return undefined;
}

// ============================================================
// Install, update, uninstall
// ============================================================

function scopeLabel(scope: MarketplaceInstallScope): string {
  return scope === 'global' ? 'global skills' : "this folder's skills";
}

function checkScope(req: SkillInstallRequest | undefined): MarketplaceInstallScope {
  if (!req || typeof req !== 'object') throw marketplaceFailure('validation', 'The request was missing.');
  if (req.scope !== 'global' && req.scope !== 'project') throw marketplaceFailure('validation', `Unknown installation scope "${String(req.scope)}".`);
  return req.scope;
}

function randomName(): string {
  return `${Date.now().toString(36)}-${randomBytes(6).toString('hex')}`;
}

/** Staging sits beside the skills folder (same volume, so the move is a rename) but outside it */
function stagingRoot(base: string): string {
  return join(dirname(base), '.skills-marketplace-tmp');
}

function cleanup(staging: string, tmpRoot: string): void {
  rmSync(staging, { recursive: true, force: true });
  try {
    rmdirSync(tmpRoot);
  } catch {
    // Something else is in flight there
  }
}

/** Refuse to install over anything already at `target`: the person's own skill, or another */
function assertTargetFree(target: string, installKey: string, name: string, scope: MarketplaceInstallScope): void {
  if (!existsSync(target)) {
    try {
      lstatSync(target);
    } catch {
      return;
    }
  }
  const marker = readMarker(target);
  if (!marker) {
    throw marketplaceFailure('conflict', `A skill named "${name}" already exists in ${scopeLabel(scope)} and was not installed from the marketplace. It was left untouched.`, { name, scope, skillPath: target });
  }
  if (marker.installKey !== installKey) {
    throw marketplaceFailure('conflict', `A different marketplace skill named "${name}" is already installed in ${scopeLabel(scope)}.`, { name, scope, skillPath: target });
  }
  throw marketplaceFailure('conflict', `"${name}" is already installed. Use Update.`, { name, scope, skillPath: target });
}

/**
 * Copy the pinned preview into `staging` (checking each file is the one downloaded) and
 * build the marker. The preview folder holds exactly the listed files.
 */
function stage(pin: PinnedPreview, staging: string, now: number): SkillMarker {
  mkdirSync(dirname(staging), { recursive: true });
  cpSync(pin.dir, staging, { recursive: true, errorOnExist: true, force: false, verbatimSymlinks: true });
  const hashes = hashFolder(staging);
  const listed = new Set(pin.files.map(file => file.path));
  if (Object.keys(hashes).length !== listed.size || Object.keys(hashes).some(path => !listed.has(path))) {
    throw marketplaceFailure('installation', 'The downloaded files changed before they were installed. Nothing was installed.');
  }
  return {
    version: 1,
    installKey: pin.installKey,
    key: pin.key,
    name: pin.name,
    displayName: pin.skill.displayName,
    sourceId: pin.skill.sourceId,
    location: pin.skill.location,
    repo: `${pin.location.owner}/${pin.location.repo}`,
    path: pin.location.path,
    ...(pin.location.ref ? { ref: pin.location.ref } : {}),
    commitSha: pin.commitSha,
    treeSha: pin.treeSha,
    installedAt: new Date(now).toISOString(),
    files: hashes,
  };
}

/** Install a previewed skill (or pin and download it now) into Global or Project */
export async function installMarketplaceSkill(req: SkillInstallRequest, ctx: InstallerContext = {}): Promise<SkillInstallResult> {
  const key = typeof req?.key === 'string' ? req.key : '';
  try {
    const scope = checkScope(req);
    const base = marketplaceSkillsDir(scope, ctx);
    let pin = getPinnedPreview(key);
    if (!pin) {
      const skill = key ? findMarketplaceSkill(key, ctx) : undefined;
      if (!skill) throw marketplaceFailure('not_found', 'This skill is not in the catalog. Refresh the marketplace and try again.');
      pin = await pinSkill(skill, ctx);
    }
    const target = join(base, pin.name);
    assertTargetFree(target, pin.installKey, pin.name, scope);

    const tmpRoot = stagingRoot(base);
    const staging = join(tmpRoot, randomName());
    try {
      const marker = stage(pin, staging, (ctx.now ?? Date.now)());
      writeMarker(staging, marker);
      mkdirSync(base, { recursive: true });
      // Checked again right before the move: a folder made meanwhile still wins
      assertTargetFree(target, pin.installKey, pin.name, scope);
      renameSync(staging, target);
    } finally {
      cleanup(staging, tmpRoot);
    }
    invalidateSkillsCache();
    return { ok: true, key, installKey: pin.installKey, name: pin.name, scope, skillPath: target, action: 'install' };
  } catch (error) {
    return { ok: false, key, error: toMarketplaceError(error, 'installation') };
  }
}

function findOwned(req: SkillInstallRequest, ctx: InstallerContext): { dir: string; marker: SkillMarker; base: string; scope: MarketplaceInstallScope } {
  const scope = checkScope(req);
  const installKey = typeof req.installKey === 'string' ? req.installKey : '';
  const found = installKey ? findInstalled(installKey, scope, ctx) : undefined;
  if (!found) throw marketplaceFailure('not_found', `This skill is not installed in ${scopeLabel(scope)}.`, { scope });
  if (!req.force && isModifiedLocally(found.dir, found.marker)) {
    throw marketplaceFailure('modified_locally', `"${found.marker.name}" has been changed since it was installed. Continuing would discard those changes.`, { name: found.marker.name, skillPath: found.dir });
  }
  return { ...found, scope };
}

/**
 * Update to the source's current version. A preview taken after the install is what the
 * person reviewed, so it is installed; anything older is stale and the head is pinned anew.
 */
export async function updateMarketplaceSkill(req: SkillInstallRequest, ctx: InstallerContext = {}): Promise<SkillInstallResult> {
  const key = typeof req?.key === 'string' ? req.key : '';
  try {
    const { dir, marker, base, scope } = findOwned(req, ctx);
    const previewed = getPinnedPreview(marker.key);
    const installedAt = Date.parse(marker.installedAt);
    const pin = previewed && previewed.installKey === marker.installKey && previewed.pinnedAt > (Number.isNaN(installedAt) ? Infinity : installedAt)
      ? previewed
      : await pinSkill(getMarketplaceSkill(marker.key) ?? skillFromMarker(marker), ctx, true);
    if (pin.name !== marker.name) {
      throw marketplaceFailure('validation', `The skill was renamed to "${pin.name}" upstream. Uninstall "${marker.name}" and install it again.`, { name: marker.name, newName: pin.name });
    }
    const tmpRoot = stagingRoot(base);
    const staging = join(tmpRoot, randomName());
    const backup = join(tmpRoot, `${randomName()}.backup`);
    try {
      const next = stage(pin, staging, (ctx.now ?? Date.now)());
      writeMarker(staging, next);
      renameSync(dir, backup);
      try {
        renameSync(staging, dir);
      } catch (error) {
        try {
          renameSync(backup, dir);
        } catch {
          throw marketplaceFailure('installation', `The update failed and the previous version could not be put back. It was kept at ${backup}.`, { backup });
        }
        throw error;
      }
      rmSync(backup, { recursive: true, force: true });
    } finally {
      cleanup(staging, tmpRoot);
    }
    invalidateSkillsCache();
    return { ok: true, key: marker.key, installKey: marker.installKey, name: marker.name, scope, skillPath: dir, action: 'update' };
  } catch (error) {
    return { ok: false, key, error: toMarketplaceError(error, 'installation') };
  }
}

/** Remove a marketplace-installed skill's folder (only one that still carries its marker) */
export async function uninstallMarketplaceSkill(req: SkillInstallRequest, ctx: InstallerContext = {}): Promise<SkillInstallResult> {
  const key = typeof req?.key === 'string' ? req.key : '';
  try {
    const { dir, marker, scope } = findOwned(req, ctx);
    const current = readMarker(dir);
    if (!current || current.installKey !== marker.installKey) throw marketplaceFailure('not_found', `This skill is not installed in ${scopeLabel(scope)}.`, { scope });
    rmSync(dir, { recursive: true, force: true });
    invalidateSkillsCache();
    return { ok: true, key: marker.key, installKey: marker.installKey, name: marker.name, scope, skillPath: dir, action: 'uninstall' };
  } catch (error) {
    return { ok: false, key, error: toMarketplaceError(error, 'installation') };
  }
}

// ============================================================
// Add from GitHub URL
// ============================================================

/**
 * Turn a GitHub folder link the person pasted into a catalog entry to preview. Only
 * https github.com links to a repository or a folder are accepted, and the folder must
 * hold a SKILL.md. A link to an Official skill opens that skill (Official wins).
 */
export async function resolveGitHubSkillUrl(url: string, opts: GitHubRequestOptions = {}): Promise<SkillResolveUrlResult> {
  try {
    const location = parseGitHubUrl(url);
    if (!location) {
      throw marketplaceFailure('unsupported', 'Only https://github.com links that point to a repository or a skill folder are supported.');
    }
    const locationKey = skillLocationKey(githubTreeUrl(location));
    const commitSha = await resolveCommitSha(location.owner, location.repo, location.ref, opts);
    let text: string;
    try {
      text = (await fetchRawFile(location.owner, location.repo, commitSha, location.path ? `${location.path}/SKILL.md` : 'SKILL.md', opts)).toString('utf-8');
    } catch (error) {
      if (error instanceof GitHubError && error.code === 'not_found') throw marketplaceFailure('not_found', 'No SKILL.md found at that location.');
      throw error;
    }
    const parsed = parseSkillMd(text);
    const folderName = location.path.split('/').filter(Boolean).pop() ?? location.repo;
    const name = parsed.name && parsed.name.length <= SKILL_NAME_MAX && SKILL_NAME_PATTERN.test(parsed.name) ? parsed.name : folderName;
    const installKey = toCatalogId(location.owner, location.repo, location.path);
    const skill: MarketplaceSkill = {
      key: `github-url/${installKey.slice('github:'.length)}`,
      id: installKey,
      sourceId: 'github-url',
      sourceName: SOURCE_NAMES['github-url'],
      tier: 'community',
      kind: 'skill',
      name,
      displayName: name,
      description: parsed.description ?? '',
      author: location.owner,
      location: githubTreeUrl(location),
      locationKey,
      ...(parsed.license ? { license: parsed.license } : {}),
    };
    rememberMarketplaceSkills([skill]);
    return { ok: true, skill };
  } catch (error) {
    return { ok: false, error: toMarketplaceError(error, 'network') };
  }
}

/** Mark the marketplace installs on catalog skills: the scopes, Update available, Modified locally */
export function annotateMarketplaceInstalls(skills: MarketplaceSkill[], states: readonly MarketplaceInstallState[]): MarketplaceSkill[] {
  if (states.length === 0) return skills;
  return skills.map(skill => {
    const location = parseGitHubUrl(skill.location);
    const installKey = location ? toCatalogId(location.owner, location.repo, location.path) : undefined;
    const mine = states.filter(state => state.key === skill.key || (installKey && state.installKey === installKey));
    if (mine.length === 0) return skill;
    const installed = new Set(skill.installed ?? []);
    for (const state of mine) installed.add(state.scope);
    return {
      ...skill,
      installed: [...installed],
      ...(mine.some(state => state.updateAvailable) ? { updateAvailable: true } : {}),
      ...(mine.some(state => state.modifiedLocally) ? { modifiedLocally: true } : {}),
    };
  });
}

