/**
 * OPS-14 (#475): Craft Agents' name and repository stay out of the web app, the API, the runner, infra/, the issue
 * templates and CONTRIBUTING.md (scripts/trademark-wording.ts), except in lines that say where the code comes from.
 */
import { describe, expect, it } from 'bun:test'
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { ATTRIBUTION_FILES, SCANNED_PATHS, scannedFiles, trademarkFindings } from '../trademark-wording'

const ROOT = join(import.meta.dir, '..', '..')

describe('the repository', () => {
  it('names Craft Agents only where a line says the code is based on it', () => {
    expect(trademarkFindings(ROOT)).toEqual([])
  })

  it('scans the folders of the issue (the web app\'s public files are in apps/web/src/public), never the attribution files', () => {
    for (const path of SCANNED_PATHS.filter(path => path !== 'apps/web/public')) expect({ path, exists: existsSync(join(ROOT, path)) }).toEqual({ path, exists: true })
    expect(existsSync(join(ROOT, 'apps/web/src/public'))).toBe(true)
    const files = scannedFiles(ROOT)
    expect(files).toContain('.github/ISSUE_TEMPLATE/bug_report.yml')
    expect(files).toContain('CONTRIBUTING.md')
    expect(files.some(file => file.startsWith('apps/platform-api/src/'))).toBe(true)
    for (const file of ATTRIBUTION_FILES) expect(files).not.toContain(file)
    // The attribution is where it belongs
    expect(readFileSync(join(ROOT, 'NOTICE'), 'utf8')).toContain('Craft Agents')
  })
})

describe('on a copy', () => {
  function copy(files: string[]): string {
    const root = mkdtempSync(join(tmpdir(), 'nexgile-trademark-'))
    for (const file of files) {
      mkdirSync(dirname(join(root, file)), { recursive: true })
      cpSync(join(ROOT, file), join(root, file))
    }
    return root
  }

  it('fails when "Craft Agents Version" is put back in the bug report template, naming the file and line', () => {
    const root = copy(['.github/ISSUE_TEMPLATE/bug_report.yml', 'CONTRIBUTING.md', 'NOTICE'])
    try {
      expect(trademarkFindings(root)).toEqual([])
      const file = join(root, '.github/ISSUE_TEMPLATE/bug_report.yml')
      writeFileSync(file, readFileSync(file, 'utf8').replace('label: Nexgile Code Version', 'label: Craft Agents Version'))
      const line = readFileSync(file, 'utf8').split('\n').findIndex(text => text.includes('Craft Agents Version')) + 1
      expect(trademarkFindings(root)).toEqual([{ file: '.github/ISSUE_TEMPLATE/bug_report.yml', line, text: 'label: Craft Agents Version' }])
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  it('allows attribution lines, finds the old repository URL anywhere scanned, and never reads NOTICE or TRADEMARK.md', () => {
    const root = copy(['NOTICE', 'TRADEMARK.md'])
    try {
      mkdirSync(join(root, 'apps/web/src'), { recursive: true })
      mkdirSync(join(root, 'infra'), { recursive: true })
      writeFileSync(join(root, 'apps/web/src/about.md'), 'Nexgile Code is based on Craft Agents.\nFork of craft-agents-oss.\n')
      writeFileSync(join(root, 'infra/notes.md'), 'See https://github.com/craft-ai-agents/craft-agents-oss for details.\n')
      mkdirSync(join(root, 'infra/node_modules/x'), { recursive: true })
      writeFileSync(join(root, 'infra/node_modules/x/README.md'), 'Craft Agents\n')
      expect(trademarkFindings(root)).toEqual([{ file: 'infra/notes.md', line: 1, text: 'See https://github.com/craft-ai-agents/craft-agents-oss for details.' }])
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })
})
