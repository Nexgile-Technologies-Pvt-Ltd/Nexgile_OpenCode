#!/usr/bin/env bun
/**
 * The release notes of a version (DSK-04 step 3): `apps/electron/resources/release-notes/<X.Y.Z>.md`, the file the
 * app shows. A prerelease (`0.16.0-rc.1`, `0.16.0-beta.2`) uses the file of its version (`0.16.0.md`). A version
 * without the file, or whose file has no bullet under any heading, cannot be released: `check-version --tag` fails
 * in the `prepare` job, before any build starts.
 *
 *   bun scripts/release/notes.ts summary <version>    one line for versions.json (`publish.ts --notes`)
 *   bun scripts/release/notes.ts markdown <version>   the whole file (the GitHub Release's body)
 */
import { existsSync, readFileSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'

export const REPO_ROOT = resolve(import.meta.dir, '..', '..')
export const RELEASE_NOTES_DIR = join(REPO_ROOT, 'apps', 'electron', 'resources', 'release-notes')
/** The longest summary written to versions.json (Settings > install a different version shows it on one line). */
export const SUMMARY_MAX = 200

export interface ReleaseNotes {
  /** The file, relative to the repository root. */
  file: string
  markdown: string
  /** The bold titles of the bullets, joined with "; " and cut at SUMMARY_MAX characters. */
  summary: string
}

/** `0.16.0-rc.1` -> `0.16.0`: the version whose notes file a release uses. */
export function notesVersion(version: string): string {
  const match = /^v?(\d+\.\d+\.\d+)(?:-[0-9A-Za-z.-]+)?$/.exec(version)
  if (!match) throw new Error(`${JSON.stringify(version)} is not a version (X.Y.Z or X.Y.Z-rc.N)`)
  return match[1]!
}

/** The bullets that sit under a heading (`- ` or `* ` lines after the first `#` line), as written. */
export function bulletsUnderHeadings(markdown: string): string[] {
  const bullets: string[] = []
  let underHeading = false
  let inFence = false
  for (const line of markdown.split(/\r?\n/)) {
    if (/^\s*(```|~~~)/.test(line)) inFence = !inFence
    if (inFence) continue
    if (/^#{1,6}\s+\S/.test(line)) underHeading = true
    else if (underHeading && /^[-*]\s+\S/.test(line)) bullets.push(line.replace(/^[-*]\s+/, ''))
  }
  return bullets
}

/** One line: each bullet's bold title (or, without one, its text up to the first sentence end). */
export function summarize(bullets: string[], max = SUMMARY_MAX): string {
  const titles = bullets.map(bullet => {
    const bold = /^\*\*(.+?)\*\*/.exec(bullet)
    const title = bold ? bold[1]! : bullet.split(/(?<=[.!?])\s/)[0]!
    return title.replace(/[*_`]/g, '').replace(/\s+/g, ' ').trim()
  }).filter(Boolean)
  const line = titles.join('; ')
  if (line.length <= max) return line
  return `${line.slice(0, max - 1).trimEnd()}…`
}

/** The notes of `version`; throws naming the file when it is missing or holds no bullet under a heading. */
export function releaseNotesFor(version: string, dir = RELEASE_NOTES_DIR): ReleaseNotes {
  const path = join(dir, `${notesVersion(version)}.md`)
  const inRepo = relative(REPO_ROOT, path)
  const file = inRepo && !inRepo.startsWith('..') ? inRepo : path
  if (!existsSync(path)) {
    throw new Error(`${file} is missing: write the release notes of ${version} there (from next.md) before tagging (docs/release.md "Cutting a release")`)
  }
  const markdown = readFileSync(path, 'utf8')
  const bullets = bulletsUnderHeadings(markdown)
  if (bullets.length === 0) throw new Error(`${file} has no bullet under a heading: it would release ${version} with empty notes`)
  return { file, markdown, summary: summarize(bullets) }
}

export function main(argv: string[], write: (text: string) => void = text => process.stdout.write(text)): number {
  const [what, version] = argv
  if ((what !== 'summary' && what !== 'markdown') || !version) {
    console.error('usage: bun scripts/release/notes.ts <summary|markdown> <version>')
    return 2
  }
  try {
    const notes = releaseNotesFor(version)
    write(what === 'summary' ? `${notes.summary}\n` : notes.markdown)
    return 0
  } catch (error) {
    console.error(`error: ${error instanceof Error ? error.message : String(error)}`)
    return 1
  }
}

if (import.meta.main) process.exit(main(process.argv.slice(2)))
