#!/usr/bin/env bun
/**
 * check-install-links.ts: the README and the bundled docs send people to the download page, never to the
 * repository's GitHub Releases page (DSK-09). The repository is private, so that page is not public; the
 * release feed on code.nexgile.com is what the app, the install scripts and the download page use.
 *
 *   bun scripts/check-install-links.ts        # prints each link with its file and line, exit 1 when there is one
 *
 * Tested by scripts/__tests__/install-links.test.ts.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'
import { AGENT_RESOURCES_ROOT } from '@nexgile/agent-resources'

const ROOT = resolve(import.meta.dir, '..')

/** The repository's GitHub Releases page, in any case (GitHub's owner and repository names are case-insensitive). */
export const RELEASES_PAGE = /github\.com\/Nexgile-Technologies-Pvt-Ltd\/Nexgile_OpenCode\/releases\b/i

export interface InstallLinkFile {
  /** Shown in the report: relative to the repository root */
  path: string
  text: string
}

export interface InstallLinkProblem {
  path: string
  /** 1-based */
  line: number
  text: string
}

/** Every line of the files that links to the GitHub Releases page. */
export function findReleasesPageLinks(files: InstallLinkFile[]): InstallLinkProblem[] {
  const problems: InstallLinkProblem[] = []
  for (const file of files) {
    file.text.split(/\r?\n/).forEach((text, index) => {
      if (RELEASES_PAGE.test(text)) problems.push({ path: file.path, line: index + 1, text: text.trim() })
    })
  }
  return problems
}

/** The bundled docs folder (packages/agent-resources/resources/docs). */
export const DOCS_DIR = join(AGENT_RESOURCES_ROOT, 'resources', 'docs')

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap(name => {
    const path = join(dir, name)
    return statSync(path).isDirectory() ? walk(path) : [path]
  })
}

/** README.md and every file of the bundled docs. */
export function installLinkFiles(root: string = ROOT, docsDir: string = DOCS_DIR): InstallLinkFile[] {
  return [join(root, 'README.md'), ...walk(docsDir)].map(path => ({ path: relative(root, path), text: readFileSync(path, 'utf-8') }))
}

export function formatProblems(problems: InstallLinkProblem[]): string {
  return problems.map(p => `${p.path}:${p.line}: links to the GitHub Releases page; link https://code.nexgile.com/download/ instead\n    ${p.text}`).join('\n')
}

if (import.meta.main) {
  const problems = findReleasesPageLinks(installLinkFiles())
  if (problems.length) {
    console.error(formatProblems(problems))
    process.exit(1)
  }
  console.log('✓ README.md and the bundled docs link the download page, not the GitHub Releases page')
}
