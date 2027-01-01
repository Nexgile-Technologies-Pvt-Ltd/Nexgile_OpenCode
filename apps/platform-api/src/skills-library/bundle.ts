/**
 * The bundle rules of a Skills Library version (SAG-03 step 2), in this order:
 *
 * 1. `readLibraryBundle` (packages/shared/src/skills/library-bundle.ts): at most 200 files and 10 MB unpacked (sizes
 *    added from the headers before any data is read; a compressed tar is expanded with a cap), no links, devices or
 *    other special entries, no absolute or `..` paths, one top folder whose `SKILL.md` names the same skill. A refusal
 *    is 422 `bundle_invalid` with `details.rule` and the file.
 * 2. The secret check of every text file (`findSecretsInContent`, ART-23's rules): a finding refuses the version with
 *    rule `secret`, the file, the line and the kind of credential, never the value (a skill folder can hold a `.env`
 *    by mistake).
 * 3. The security scan (`scanPackage`, the desktop's install scan) on the files written to a new temporary folder,
 *    which is removed afterwards whatever happens. Under `block-high` a high finding refuses the version with 422
 *    `scan_blocked` and the findings' rule, file and line; under `warn` the version is kept with the report.
 *
 * What is stored is the canonical tar of the checked files (`packLibraryBundle`: sorted, mode 0644/0755, time 0), so
 * the same files always give the same bytes and SHA-256, whatever tool made the tar that was sent.
 */
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { LIBRARY_SCAN_FINDINGS_MAX, type LibraryScanFinding, type LibraryScanLevel, type LibraryScanReport } from '@nexgile/platform-client'
import { findSecretsInContent } from '@nexgile/shared/artifacts/secret-check'
import { LibraryBundleError, packLibraryBundle, readLibraryBundle, sha256Hex, unpackLibraryBundle, type LibraryBundleFile } from '@nexgile/shared/skills/library-bundle'
import { scanPackage, type ScanSeverity } from '@nexgile/shared/security-scan'
import { ApiError } from '../http/errors.ts'

export interface CheckedBundle {
  name: string
  description: string | null
  /** The canonical tar that is stored. */
  tar: Uint8Array
  sha256: string
  fileCount: number
  unpackedBytes: number
  scan: LibraryScanReport
}

const SEVERITY: Record<ScanSeverity, LibraryScanFinding['severity']> = { critical: 'high', high: 'high', medium: 'medium', low: 'low', info: 'low' }
const MATCH_MAX = 200

const textDecoder = new TextDecoder('utf-8', { fatal: true })

/** The text of a file, or null for a binary one (not UTF-8, or holding a NUL). */
function textOf(bytes: Uint8Array): string | null {
  if (bytes.includes(0)) return null
  try {
    return textDecoder.decode(bytes)
  } catch {
    return null
  }
}

function invalid(rule: string, message: string, extra: Record<string, unknown> = {}): ApiError {
  return new ApiError('bundle_invalid', message, { details: { rule, ...extra } })
}

/** Step 2: the first secret in a text file, as a refusal naming the file, line and kind (never the value). */
function checkSecrets(files: readonly LibraryBundleFile[]): void {
  for (const f of files) {
    const text = textOf(f.bytes)
    if (text === null) continue
    const found = findSecretsInContent(text)[0]
    if (!found) continue
    const line = found.line ?? 1
    throw invalid('secret', `"${f.path}" line ${line} looks like ${found.label}. Remove it from the skill and publish again.`, { file: f.path, line, secretRule: found.rule })
  }
}

/** Step 3: the scan of the files, in a temporary folder that is always removed. */
export function scanBundle(name: string, files: readonly LibraryBundleFile[], level: LibraryScanLevel, tmpRoot: string = tmpdir()): LibraryScanReport {
  const dir = mkdtempSync(join(tmpRoot, 'nexgile-skill-scan-'))
  try {
    const skillDir = join(dir, name)
    unpackLibraryBundle({ files: [...files] }, skillDir)
    return scanReportOf(skillDir, { kind: 'skill', name }, level)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

/** What the scan finds in a folder, as it is kept and shown. */
export function scanReportOf(dir: string, about: { kind: 'skill' | 'plugin'; name: string }, level: LibraryScanLevel): LibraryScanReport {
  const report = scanPackage(dir, about)
  const counts = { high: 0, medium: 0, low: 0 }
  for (const [severity, n] of Object.entries(report.counts) as Array<[ScanSeverity, number]>) counts[SEVERITY[severity]] += n
  const findings: LibraryScanFinding[] = report.findings.slice(0, LIBRARY_SCAN_FINDINGS_MAX).map((f) => ({
    severity: SEVERITY[f.severity],
    ruleId: f.rule.slice(0, 100),
    file: f.file.slice(0, 500),
    line: f.line ?? 0,
    reason: f.message.slice(0, 300),
    // A credential rule's excerpt would be the credential: never kept
    match: f.rule.startsWith('secret.') || f.category === 'credentials' ? '' : (f.excerpt ?? '').slice(0, MATCH_MAX),
  }))
  return {
    files: report.fileCount,
    bytes: report.totalBytes,
    counts,
    findings,
    truncated: report.truncated === true || report.findings.length > LIBRARY_SCAN_FINDINGS_MAX,
    level,
  }
}

/** Steps 1 to 3 on a tar as it was sent; the checked bundle, or 422 `bundle_invalid` / `scan_blocked`. */
export function checkBundle(input: Uint8Array, opts: { scanLevel: LibraryScanLevel; tmpRoot?: string }): CheckedBundle {
  let bundle
  try {
    bundle = readLibraryBundle(input)
  } catch (err) {
    if (err instanceof LibraryBundleError) throw invalid(err.rule, err.message, err.file !== undefined ? { file: err.file } : {})
    throw err
  }
  checkSecrets(bundle.files)
  const scan = scanBundle(bundle.name, bundle.files, opts.scanLevel, opts.tmpRoot)
  if (opts.scanLevel === 'block-high' && scan.counts.high > 0) {
    const high = scan.findings.filter((f) => f.severity === 'high').map((f) => ({ ruleId: f.ruleId, file: f.file, line: f.line }))
    throw new ApiError('scan_blocked', `The scan found ${scan.counts.high} high finding${scan.counts.high === 1 ? '' : 's'}, which this organisation blocks.`, { details: { findings: high } })
  }
  const tar = packLibraryBundle(bundle.name, bundle.files)
  return { name: bundle.name, description: bundle.description, tar, sha256: sha256Hex(tar), fileCount: bundle.files.length, unpackedBytes: bundle.unpackedBytes, scan }
}
