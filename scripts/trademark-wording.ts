/**
 * Trademark wording (OPS-14, #475): Craft Agents' name and repository stay out of what Nexgile ships and publishes, except
 * where a line says where the code comes from ("based on Craft Agents", "Fork of ...").
 *
 *   bun scripts/trademark-wording.ts [--root <folder>]     exit 1, with each line, when a scanned file names them
 *
 * NOTICE, TRADEMARK.md and LICENSE are not scanned: they carry the attribution. scripts/__tests__/trademark-wording.test.ts
 * runs it on the repository.
 */
import { spawnSync } from 'node:child_process'
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'

/** The folders and files scanned, repository-relative. apps/web/public is the issue's name for the web app's public files, which live in apps/web/src/public. */
export const SCANNED_PATHS = ['apps/web/src', 'apps/web/public', 'apps/platform-api/src', 'apps/cloud-runner/src', 'infra', '.github/ISSUE_TEMPLATE', 'CONTRIBUTING.md'] as const
/** Never scanned: the attribution files */
export const ATTRIBUTION_FILES = ['NOTICE', 'TRADEMARK.md', 'LICENSE'] as const

const NAMES = /Craft Agents|craft-agents-oss/
/** The same names as bytes, to skip a file that holds neither without decoding it */
const NAME_BYTES = ['Craft Agents', 'craft-agents-oss'].map(name => Buffer.from(name))
/** A line that says where the code comes from */
const ATTRIBUTION = /based on|Fork/
/** Folders a walk skips when the root is not a Git checkout (build output, installs, local data) */
const SKIPPED_DIRS = new Set(['node_modules', 'dist', '.data', '.git', 'test-results', 'playwright-report'])
const MAX_BYTES = 2 * 1024 * 1024

export interface WordingFinding {
  file: string
  line: number
  text: string
}

function walk(root: string, path: string, out: string[]): void {
  const full = join(root, path)
  if (!existsSync(full)) return
  const stat = statSync(full)
  if (stat.isFile()) {
    out.push(path)
    return
  }
  for (const name of readdirSync(full).sort()) {
    if (SKIPPED_DIRS.has(name)) continue
    walk(root, `${path}/${name}`, out)
  }
}

/** The scanned files: Git's tracked files in a checkout (so local data and build output are left out), else a walk. */
export function scannedFiles(root: string, paths: readonly string[] = SCANNED_PATHS): string[] {
  const git = existsSync(join(root, '.git')) ? spawnSync('git', ['ls-files', '-z', '--', ...paths], { cwd: root, encoding: 'utf8' }) : null
  const files: string[] = []
  if (git && git.status === 0) files.push(...git.stdout.split('\0').filter(Boolean))
  else for (const path of paths) walk(root, path, files)
  const skipped = new Set<string>(ATTRIBUTION_FILES)
  return files.filter(file => !skipped.has(file)).sort()
}

/** Every line of a scanned file that names Craft Agents or its repository without saying where the code comes from. */
export function trademarkFindings(root: string, paths: readonly string[] = SCANNED_PATHS): WordingFinding[] {
  const findings: WordingFinding[] = []
  for (const file of scannedFiles(root, paths)) {
    const full = join(root, file)
    if (!existsSync(full) || statSync(full).size > MAX_BYTES) continue
    const content = readFileSync(full)
    if (content.subarray(0, 8000).includes(0)) continue
    // Neither name holds a line break, so a file without either has no finding. Checking the bytes first keeps the
    // split and the regular expressions to the few files that name them: under Bun 1.3.10 on Windows, splitting
    // every scanned file crashed `bun test` (DSK-06)
    if (!NAME_BYTES.some(name => content.includes(name))) continue
    content.toString('utf8').split(/\r?\n/).forEach((text, index) => {
      if (NAMES.test(text) && !ATTRIBUTION.test(text)) findings.push({ file, line: index + 1, text: text.trim() })
    })
  }
  return findings
}

export function main(argv: string[]): number {
  const at = argv.indexOf('--root')
  const root = resolve(at >= 0 && argv[at + 1] ? argv[at + 1]! : join(import.meta.dir, '..'))
  const findings = trademarkFindings(root)
  for (const finding of findings) console.error(`✗ ${relative(process.cwd(), join(root, finding.file)) || finding.file}:${finding.line}: ${finding.text}`)
  if (findings.length) {
    console.error(`${findings.length} line(s) name Craft Agents or craft-agents-oss: use Nexgile Code's names and repository, or say "based on Craft Agents" where the line describes where the code comes from (OPS-14).`)
    return 1
  }
  console.log(`✓ Trademark wording: ${scannedFiles(root).length} files, no Craft Agents name outside attribution`)
  return 0
}

if (import.meta.main) process.exit(main(process.argv.slice(2)))
