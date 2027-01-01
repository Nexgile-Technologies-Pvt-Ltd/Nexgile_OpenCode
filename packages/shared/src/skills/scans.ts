/**
 * Security scan reports of installed workspace skills (#66), kept in
 * {workspace}/skills/.security-scans.json by skill slug.
 */

import { mkdirSync, readFileSync, renameSync, writeFileSync } from '../utils/guarded-fs.ts';
import { dirname, join } from 'path';
import { getWorkspaceSkillsPath } from '../workspaces/storage.ts';
import type { SecurityScanReport } from '../security-scan/types.ts';

export const SKILL_SCANS_FILE = '.security-scans.json';

export interface SkillScanRecord {
  scan: SecurityScanReport;
  /** The user installed it although the scan had findings */
  accepted?: boolean;
  installedAt: number;
}

function scansPath(workspaceRoot: string): string {
  return join(getWorkspaceSkillsPath(workspaceRoot), SKILL_SCANS_FILE);
}

/** Scan reports of installed skills, by slug */
export function readSkillScans(workspaceRoot: string): Record<string, SkillScanRecord> {
  try {
    const raw = JSON.parse(readFileSync(scansPath(workspaceRoot), 'utf-8'));
    return raw && typeof raw === 'object' && !Array.isArray(raw) ? raw as Record<string, SkillScanRecord> : {};
  } catch {
    return {};
  }
}

/** Remember (or with undefined, forget) the scan report of an installed skill */
export function recordSkillScan(workspaceRoot: string, slug: string, record: SkillScanRecord | undefined): void {
  const scans = readSkillScans(workspaceRoot);
  if (!record && !(slug in scans)) return;
  if (record) scans[slug] = record;
  else delete scans[slug];
  const path = scansPath(workspaceRoot);
  mkdirSync(dirname(path), { recursive: true });
  const tmp = `${path}.${process.pid}.tmp`;
  writeFileSync(tmp, JSON.stringify(scans, null, 2));
  renameSync(tmp, path);
}
