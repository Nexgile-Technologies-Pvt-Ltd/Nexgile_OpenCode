/**
 * Installing a standalone skill into a workspace (#66): a folder with a
 * SKILL.md, from a local folder, a Git repository or an uploaded zip. The
 * copy is scanned first; findings to review stop the install until the user
 * accepts that exact content. Scan reports are kept in
 * {workspace}/skills/.security-scans.json (see scans.ts).
 */

import { cpSync, existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, statSync } from '../utils/guarded-fs.ts';
import { tmpdir } from 'os';
import { basename, join } from 'path';
import { getWorkspaceSkillsPath } from '../workspaces/storage.ts';
import { gateOnScan, linksOutSentence } from '../plugins/install.ts';
import { toPluginName } from '../plugins/paths.ts';
import type { PluginInstallResult } from '../plugins/types.ts';
import { linksOut } from '../security-scan/package-links.ts';
import { scanPackage } from '../security-scan/scanner.ts';
import type { ScanPolicy } from '../security-scan/types.ts';
import { invalidateSkillsCache, loadSkillsFromDir } from './storage.ts';
import { recordSkillScan } from './scans.ts';

export { SKILL_SCANS_FILE, readSkillScans, recordSkillScan, type SkillScanRecord } from './scans.ts';

const SKIPPED_ENTRIES = new Set(['.git', 'node_modules', '.DS_Store']);

export interface InstallSkillOptions {
  /** Slug to install under (default: the folder name) */
  slug?: string;
  /** Replace an installed skill with the same slug */
  overwrite?: boolean;
  /** Content hash of a reviewed scan report ("Install anyway") */
  acceptScan?: string;
  policy?: ScanPolicy;
}

/** Whether a folder is a standalone skill (has SKILL.md at its root) */
export function isSkillFolder(dir: string): boolean {
  return existsSync(join(dir, 'SKILL.md'));
}

function failure(error: string): PluginInstallResult {
  return { success: false, kind: 'skill', error, issues: [] };
}

/** Install a skill folder (with SKILL.md) into {workspace}/skills/{slug} */
export function installSkillFromFolder(
  workspaceRoot: string,
  folder: string,
  options: InstallSkillOptions = {},
): PluginInstallResult {
  if (!existsSync(folder) || !statSync(folder).isDirectory()) return failure(`Folder not found: ${folder}`);
  if (!isSkillFolder(folder)) return failure('The folder has no SKILL.md');
  const own = realpathSync(folder);
  const leadingOut = linksOut(own);
  if (leadingOut.length > 0) return failure(linksOutSentence('skill', leadingOut));
  const slug = toPluginName(options.slug ?? basename(folder));
  if (!slug) return failure('The skill needs a folder name');

  const skillsDir = getWorkspaceSkillsPath(workspaceRoot);
  const target = join(skillsDir, slug);
  if (existsSync(target) && !options.overwrite) return failure(`A skill named "${slug}" already exists`);

  const parent = mkdtempSync(join(tmpdir(), 'nexgile-skill-'));
  const staged = join(parent, slug);
  try {
    // Its links stay as they are written, as in plugins/install.ts
    cpSync(own, staged, { recursive: true, verbatimSymlinks: true, filter: (src) => !SKIPPED_ENTRIES.has(basename(src)) });
    const skill = loadSkillsFromDir(parent, 'workspace').find(s => s.slug === slug);
    if (!skill) return failure('SKILL.md needs YAML frontmatter with "name" and "description"');

    const scan = scanPackage(staged, { kind: 'skill', name: skill.metadata.name });
    const stop = gateOnScan(scan, options, []);
    if (stop) return { ...stop, kind: 'skill' };

    mkdirSync(skillsDir, { recursive: true });
    if (existsSync(target)) rmSync(target, { recursive: true, force: true });
    cpSync(staged, target, { recursive: true, verbatimSymlinks: true });
    recordSkillScan(workspaceRoot, slug, { scan, accepted: scan.verdict !== 'clean' || undefined, installedAt: Date.now() });
    invalidateSkillsCache();
    return { success: true, kind: 'skill', skill: { slug, name: skill.metadata.name }, issues: [], scan };
  } catch (e) {
    return failure(e instanceof Error ? e.message : String(e));
  } finally {
    rmSync(parent, { recursive: true, force: true });
  }
}
