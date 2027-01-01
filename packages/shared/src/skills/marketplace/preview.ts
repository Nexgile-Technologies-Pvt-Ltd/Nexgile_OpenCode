/**
 * Skill detail preview (SKL-02, #179). Node-only.
 *
 * Like the Coding Agent's `resolveDetail` (installer.ts, f23a485): the app never
 * sends a download location. It names a skill by the `key` a catalog page handed
 * out (or a GitHub link resolved to one, SKL-03), and the host looks the location
 * up in its own index. Previewing pins the skill to one commit, checks the listing
 * against the Agent Skills rules and limits, and downloads every file — each checked
 * against the git blob sha GitHub listed — into a temporary folder outside every
 * skills folder. Nothing is written to a skills folder before Install, which then
 * installs exactly the previewed files.
 */

import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from '../../utils/guarded-fs.ts';
import { tmpdir } from 'os';
import { dirname, join } from 'path';
import {
  GitHubError,
  fetchRawFile,
  getFolderTreeSha,
  gitBlobSha,
  listFolderRecursive,
  parseGitHubUrl,
  resolveCommitSha,
  toCatalogId,
  type GitHubFolderFile,
  type GitHubLocation,
  type GitHubRequestOptions,
} from './github.ts';
import type { MarketplaceSkill, SkillDetailResult, SkillPreviewWarning, SkillsMarketplaceError, SkillsMarketplaceErrorCode } from './types.ts';
import { MAX_FILE_BYTES, MAX_TOTAL_BYTES, safeJoin, validateFolderListing, validateSkillMdContent } from './validate.ts';
import { SkillScanCancelled, scanSkillFolder, shownScan } from './scan.ts';
import { marketplacePolicyFailure, marketplaceVerdict } from './policy.ts';
import { currentSkillsPolicy } from '../policy-state.ts';
import { scanLevelOf, type SkillsPolicyDecision, type SkillsPolicyScanLevel } from '../skills-policy.ts';
import type { SkillScanProgress, SkillScanSummary } from '../skill-scan.ts';

// ============================================================
// The host's index of skills the app may name
// ============================================================

const known = new Map<string, MarketplaceSkill>();
const MAX_KNOWN = 5_000;

/** Remember the skills a catalog page handed out, so a preview can name them by key */
export function rememberMarketplaceSkills(skills: readonly MarketplaceSkill[]): void {
  for (const skill of skills) {
    known.delete(skill.key);
    known.set(skill.key, skill);
  }
  while (known.size > MAX_KNOWN) known.delete(known.keys().next().value!);
}

export function getMarketplaceSkill(key: string): MarketplaceSkill | undefined {
  return known.get(key);
}

// ============================================================
// Errors
// ============================================================

/** What a failure the install scan caused carries for the findings card (SKL-04) */
export interface ScanFailureExtra {
  scan: SkillScanSummary;
  scanPolicy: SkillsPolicyScanLevel;
  /** Update: the new version's tree, for "Update anyway" */
  treeSha?: string;
}

/** A failure already shaped for the app */
export class MarketplaceFailure extends Error {
  constructor(readonly error: SkillsMarketplaceError, readonly scanExtra?: ScanFailureExtra) {
    super(error.message);
    this.name = 'MarketplaceFailure';
  }
}

/** The scan a failed install or update shows, when the scan refused it */
export function scanExtraOf(error: unknown): Partial<ScanFailureExtra> {
  if (!(error instanceof MarketplaceFailure) || !error.scanExtra) return {};
  const { scan, scanPolicy, treeSha } = error.scanExtra;
  return { scan: shownScan(scan), scanPolicy, ...(treeSha ? { treeSha } : {}) };
}

const CANCELLED_MESSAGE = 'The scan was cancelled. Nothing was installed.';

export function marketplaceFailure(code: SkillsMarketplaceErrorCode, message: string, details?: Record<string, string>): MarketplaceFailure {
  return new MarketplaceFailure(details ? { code, message, details } : { code, message });
}

/** Map anything thrown onto an error the app can show */
export function toMarketplaceError(error: unknown, fallback: SkillsMarketplaceErrorCode, signal?: AbortSignal): SkillsMarketplaceError {
  if (error instanceof MarketplaceFailure) return error.error;
  // Cancel stops the downloads and the scan (SKL-04)
  if (error instanceof SkillScanCancelled || signal?.aborted) return { code: 'scan_cancelled', message: CANCELLED_MESSAGE };
  if (error instanceof GitHubError) {
    switch (error.code) {
      case 'rate_limited':
        return error.resetAt
          ? { code: 'rate_limited', message: `GitHub's limit for anonymous requests has been reached. It resets at ${error.resetAt}.`, details: { resetAt: error.resetAt } }
          : { code: 'rate_limited', message: "GitHub's limit for anonymous requests has been reached. Try again later." };
      case 'not_found':
        return { code: 'not_found', message: 'The skill could not be found on GitHub. It may have been moved, renamed or deleted.' };
      case 'token_refused':
        return { code: 'token_refused', message: '' };
      default:
        return { code: 'network', message: error.message || 'GitHub could not be reached.' };
    }
  }
  return { code: fallback, message: error instanceof Error ? error.message : String(error) };
}

// ============================================================
// Pinned previews
// ============================================================

/** A skill resolved to one commit, its files downloaded to `dir` */
export interface PinnedPreview {
  key: string;
  skill: MarketplaceSkill;
  location: GitHubLocation;
  /** `github:<owner>/<repo>/<path>` */
  installKey: string;
  commitSha: string;
  /** Git tree sha of the folder at `commitSha` (update checks, SKL-03) */
  treeSha: string;
  files: GitHubFolderFile[];
  /** SKILL.md name: the folder it installs into */
  name: string;
  pinnedAt: number;
  /** Temporary folder holding exactly the listed files, verified */
  dir: string;
  /** The install scan of `dir`, by the level it ran under (SKL-04) */
  scans?: Partial<Record<SkillsPolicyScanLevel, SkillScanSummary>>;
}

/**
 * The install scan of a pinned preview (SKL-04): what Install would write.
 * Kept on the pin, so an Install after the preview does not scan again.
 */
export async function scanPinnedPreview(pin: PinnedPreview, level: SkillsPolicyScanLevel, opts: Pick<ResolvePreviewOptions, 'signal' | 'onScanProgress' | 'now'> = {}): Promise<SkillScanSummary | undefined> {
  if (level === 'off') return undefined;
  const cached = pin.scans?.[level];
  if (cached) return cached;
  const scan = await scanSkillFolder(pin.dir, pin.name, level, { signal: opts.signal, onProgress: opts.onScanProgress, now: opts.now });
  pin.scans = { ...pin.scans, [level]: scan };
  return scan;
}

const pinned = new Map<string, PinnedPreview>();
/** Previews kept on disk at most; the oldest folder is removed first */
const MAX_PINNED = 8;

/** Root of the temporary preview folders (outside every skills folder) */
export function defaultPreviewRoot(): string {
  return join(tmpdir(), 'nexgile-skill-previews');
}

export function getPinnedPreview(key: string): PinnedPreview | undefined {
  const pin = pinned.get(key);
  return pin && existsSync(pin.dir) ? pin : undefined;
}

function forgetPin(key: string): void {
  const pin = pinned.get(key);
  if (!pin) return;
  pinned.delete(key);
  rmSync(pin.dir, { recursive: true, force: true });
}

function keepPin(pin: PinnedPreview): void {
  const old = pinned.get(pin.key);
  if (old && old.dir !== pin.dir) rmSync(old.dir, { recursive: true, force: true });
  pinned.delete(pin.key);
  pinned.set(pin.key, pin);
  while (pinned.size > MAX_PINNED) forgetPin(pinned.keys().next().value!);
}

/** Drop every preview and its folder. Tests only. */
export function resetMarketplacePreviews(): void {
  for (const key of [...pinned.keys()]) forgetPin(key);
  known.clear();
}

export interface ResolvePreviewOptions extends GitHubRequestOptions {
  /** Where the temporary preview folders go (default: the OS temp folder) */
  previewRoot?: string;
  now?: () => number;
  /** The skills policy (SKL-04). Default: the managed setting in force now. */
  policy?: SkillsPolicyDecision;
  /** The progress line beside Cancel: downloads, then the install scan */
  onScanProgress?: (progress: SkillScanProgress) => void;
}

/** The last path segment of the skill folder (the repository name for a repo-root skill) */
function remoteFolderName(location: GitHubLocation): string {
  const segments = location.path.split('/').filter(Boolean);
  return segments.length > 0 ? segments[segments.length - 1]! : location.repo;
}

/**
 * Download every listed file into `dir`, each checked against the size limits and the
 * blob sha GitHub listed. Sequential, so a failure stops at once.
 */
async function downloadInto(location: GitHubLocation, commitSha: string, files: GitHubFolderFile[], dir: string, opts: GitHubRequestOptions, onProgress?: (progress: SkillScanProgress) => void): Promise<void> {
  let totalBytes = 0;
  let done = 0;
  onProgress?.({ phase: 'download', done, total: files.length });
  for (const file of files) {
    if (opts.signal?.aborted) throw new SkillScanCancelled();
    const content = await fetchRawFile(location.owner, location.repo, commitSha, file.repoPath, opts);
    if (content.length > MAX_FILE_BYTES) throw marketplaceFailure('validation', `"${file.path}" is larger than the per-file limit. Nothing was installed.`, { file: file.path });
    totalBytes += content.length;
    if (totalBytes > MAX_TOTAL_BYTES) throw marketplaceFailure('validation', 'The skill is larger than the size limit. Nothing was installed.');
    if (gitBlobSha(content) !== file.sha.toLowerCase()) {
      throw marketplaceFailure('validation', `"${file.path}" did not match the file GitHub listed, so the download was stopped. Nothing was installed.`, { file: file.path });
    }
    const destination = safeJoin(dir, file.path);
    mkdirSync(dirname(destination), { recursive: true });
    writeFileSync(destination, content, { flag: 'wx' });
    onProgress?.({ phase: 'download', done: ++done, total: files.length });
  }
}

/**
 * Pin a skill to a commit and download it to a temporary folder. `fresh` asks GitHub
 * for the ref's current head even when a pin exists (what an update wants).
 */
export async function pinSkill(skill: MarketplaceSkill, opts: ResolvePreviewOptions = {}, fresh = false): Promise<PinnedPreview & { skillMd: string; totalBytes: number; hasScripts: boolean; license?: string; warnings: SkillPreviewWarning[] }> {
  const location = parseGitHubUrl(skill.location);
  if (!location) {
    throw marketplaceFailure('unsupported', "This skill's source is not a GitHub folder, so it cannot be previewed or installed here. Use View source.");
  }
  const gh: GitHubRequestOptions = { token: opts.token, signal: opts.signal };
  const commitSha = await resolveCommitSha(location.owner, location.repo, location.ref, gh);

  const existing = !fresh ? getPinnedPreview(skill.key) : undefined;
  let files: GitHubFolderFile[];
  try {
    files = existing?.commitSha === commitSha ? existing.files : await listFolderRecursive(location.owner, location.repo, commitSha, location.path, gh);
  } catch (error) {
    // Cancelled while the folder was being listed: says nothing about the skill
    if (gh.signal?.aborted) throw new SkillScanCancelled();
    // Not a transport error: the listing refused the folder's shape (too many directories)
    if (error instanceof Error && !(error instanceof GitHubError)) throw marketplaceFailure('validation', error.message);
    throw error;
  }
  const listing = validateFolderListing(files);
  if (!listing.ok) throw new MarketplaceFailure(listing.error);

  let dir = existing?.commitSha === commitSha ? existing.dir : undefined;
  if (!dir) {
    const root = opts.previewRoot ?? defaultPreviewRoot();
    mkdirSync(root, { recursive: true });
    dir = mkdtempSync(join(root, 'preview-'));
    try {
      await downloadInto(location, commitSha, files, dir, gh, opts.onScanProgress);
    } catch (error) {
      rmSync(dir, { recursive: true, force: true });
      throw error;
    }
  }

  const skillMd = readFileSync(join(dir, 'SKILL.md'), 'utf-8');
  const md = validateSkillMdContent(skillMd);
  if (!md.ok) {
    if (!existing || existing.dir !== dir) rmSync(dir, { recursive: true, force: true });
    throw new MarketplaceFailure(md.error);
  }
  const treeSha = existing?.commitSha === commitSha ? existing.treeSha : await getFolderTreeSha(location.owner, location.repo, commitSha, location.path, gh);

  const warnings: SkillPreviewWarning[] = [];
  const folder = remoteFolderName(location);
  if (folder !== md.name) warnings.push({ code: 'nameMismatch', folder, name: md.name });
  const verified = skill.tier === 'official' || skill.verified === true;
  if (!verified) warnings.push({ code: 'unverified' });
  if (listing.hasScripts) warnings.push({ code: 'scripts' });

  const pin: PinnedPreview = {
    key: skill.key,
    skill,
    location,
    installKey: toCatalogId(location.owner, location.repo, location.path),
    commitSha,
    treeSha,
    files,
    name: md.name,
    pinnedAt: (opts.now ?? Date.now)(),
    dir,
  };
  keepPin(pin);
  return { ...pin, skillMd, totalBytes: listing.totalBytes, hasScripts: listing.hasScripts, ...(md.license ? { license: md.license } : {}), warnings };
}

/**
 * Everything the preview screen shows, pinned to one commit and downloaded to a
 * temporary folder. A later Install of the same key installs these files.
 */
export async function resolveSkillDetail(key: string, opts: ResolvePreviewOptions = {}): Promise<SkillDetailResult> {
  const skill = typeof key === 'string' && key ? known.get(key) : undefined;
  if (!skill) {
    return { ok: false, key, error: { code: 'not_found', message: 'This skill is not in the catalog. Refresh the marketplace and try again.' } };
  }
  try {
    // A channel the skills policy turned off makes no request at all (SKL-04)
    const decision = opts.policy ?? currentSkillsPolicy();
    if (marketplaceVerdict(decision, skill) === 'turnedOff') throw marketplacePolicyFailure(decision, 'turnedOff');
    const resolved = await pinSkill(skill, opts);
    const license = resolved.license ?? skill.license;
    const scanPolicy = scanLevelOf(decision);
    const scan = await scanPinnedPreview(resolved, scanPolicy, opts);
    const notAllowed = marketplaceVerdict(decision, { ...skill, name: resolved.name }) === 'notAllowed';
    return {
      ok: true,
      detail: {
        skill: { ...skill, name: resolved.name, ...(license ? { license } : {}), ...(notAllowed ? { notAllowed: true } : {}) },
        ...(scan ? { scan: shownScan(scan) } : {}),
        scanPolicy,
        skillMd: resolved.skillMd,
        files: resolved.files.map(file => ({ path: file.path, size: file.size })),
        totalBytes: resolved.totalBytes,
        hasScripts: resolved.hasScripts,
        commitSha: resolved.commitSha,
        warnings: resolved.warnings,
        installKey: resolved.installKey,
        treeSha: resolved.treeSha,
      },
    };
  } catch (error) {
    return { ok: false, key, error: toMarketplaceError(error, 'network', opts.signal) };
  }
}
