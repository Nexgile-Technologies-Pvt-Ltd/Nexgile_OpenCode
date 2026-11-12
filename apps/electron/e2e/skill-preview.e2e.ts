/**
 * SKL-02 (#179): skill detail preview before install.
 *
 * GitHub and Smithery are faked by a local server. Opening a skill in the Skills
 * Marketplace shows its SKILL.md as the agent will get it, the files with sizes, the
 * license, the pinned commit, "Includes scripts" for a skill with scripts, the
 * unverified notice for an unverified community skill, warnings and View source.
 * The preview downloads to a temporary folder only: the skills folders are unchanged.
 */
import { existsSync, mkdirSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { expect, test } from './support/fixtures'
import { startFakeLlmServer, type FakeLlmServer } from './support/fake-llm-server'
import { setUpFakeModel } from './support/chat'
import { startFakeSkillSources } from './support/fake-skill-sources'

let llm: FakeLlmServer

test.beforeEach(async () => {
  llm = await startFakeLlmServer({ reply: 'ok' })
})

test.afterEach(async () => {
  await llm.close()
})

const PDF_MD = '---\nname: pdf\ndescription: Read, merge and fill PDF files\nlicense: Apache-2.0\n---\n\n# PDF\n\nUse scripts/fill.py to fill forms.\n'
const NOTES_MD = '---\nname: meeting-notes\ndescription: Turns transcripts into notes\n---\n\n# Meeting notes\n'
const MOD = process.platform === 'darwin' ? 'Meta' : 'Control'

async function openMarketplace(window: Page): Promise<void> {
  await window.keyboard.press(`${MOD}+Shift+P`)
  const input = window.getByTestId('command-palette').getByRole('combobox')
  await expect(input).toBeFocused()
  await window.keyboard.type('Browse Skills Marketplace')
  await expect(window.getByTestId('command-palette').getByRole('option').first()).toContainText('Browse Skills Marketplace')
  await window.keyboard.press('Enter')
  await expect(window.getByRole('heading', { name: 'Skills Marketplace' })).toBeVisible()
}

const rows = (window: Page) => window.getByTestId('skills-marketplace-entry')
const row = (window: Page, name: string) => rows(window).filter({ has: window.getByText(name, { exact: true }) })
const tab = (window: Page, name: string) => window.getByRole('radiogroup', { name: 'Marketplace view' }).getByRole('radio', { name })
const shots = process.env.SKL02_SCREENSHOTS

function listDir(dir: string): string[] {
  return existsSync(dir) ? readdirSync(dir).sort() : []
}

function workspaceRoot(configDir: string): string {
  const config = JSON.parse(readFileSync(join(configDir, 'config.json'), 'utf-8')) as { workspaces: Array<{ rootPath: string }> }
  return config.workspaces[0]!.rootPath
}

test('Skills Marketplace preview: SKILL.md, files, license, commit, scripts and unverified notices; nothing installed', async ({ launch, profile }) => {
  test.setTimeout(180_000)
  const sources = await startFakeSkillSources(
    {
      'anthropics/skills': {
        'skills/pdf/SKILL.md': PDF_MD,
        'skills/pdf/reference.md': '# Reference\n'.repeat(200),
        'skills/pdf/scripts/fill.py': 'print("fill")\n',
      },
      'someone/meeting-notes': { 'SKILL.md': NOTES_MD, 'templates/notes.md': '# Notes\n' },
    },
    [{ namespace: 'someone', slug: 'meeting-notes', displayName: 'meeting-notes', description: 'Turns transcripts into notes', gitUrl: 'https://github.com/someone/meeting-notes', verified: false }],
  )
  const tmp = join(profile.home, 'tmp')
  mkdirSync(tmp, { recursive: true })
  try {
    // The app's temp folder: TMPDIR on macOS and Linux, TEMP / TMP on Windows
    const { window } = await launch({ env: { ...sources.env(), TMPDIR: tmp, TEMP: tmp, TMP: tmp } })
    await setUpFakeModel(window, llm)
    const skillsBefore = listDir(join(workspaceRoot(profile.configDir), 'skills'))
    await openMarketplace(window)

    // Opening a skill shows its preview
    await row(window, 'Pdf').getByRole('button', { name: 'View details for Pdf' }).click()
    const detail = window.getByTestId('skill-detail')
    await expect(detail.getByTestId('skill-detail-title')).toHaveText('Pdf')
    await expect(detail.getByTestId('skill-md')).toContainText('Use scripts/fill.py to fill forms.')
    expect(await detail.getByTestId('skill-md').textContent()).toBe(PDF_MD)
    await expect(detail.getByText('This is exactly what the agent will be told when it uses this skill.')).toBeVisible()
    await expect(detail.getByTestId('skill-detail-meta')).toHaveText('by Anthropic · License: Apache-2.0')
    await expect(detail.getByText('Official', { exact: true })).toBeVisible()
    await expect(detail.getByTestId('skill-detail-files-summary')).toHaveText(`3 files, ${((PDF_MD.length + 2400 + 14) / 1024).toFixed(1)} KB in total`)
    const files = detail.getByTestId('skill-detail-files').getByRole('listitem')
    await expect(files).toHaveCount(3)
    await expect(files.filter({ hasText: 'reference.md' })).toContainText('2.3 KB')
    await expect(files.filter({ hasText: 'scripts/fill.py' })).toContainText('14 B')
    await expect(detail.getByTestId('skill-detail-commit')).toHaveText(/^Pinned to commit [0-9a-f]{7}$/)
    // AC: a skill with scripts shows "Includes scripts"
    await expect(detail.getByTestId('skill-detail-scripts')).toContainText('Includes scripts')
    await expect(detail.getByTestId('skill-detail-scripts')).toContainText('This skill includes scripts the agent may run. Review them before installing.')
    await expect(detail.getByTestId('skill-detail-unverified')).toHaveCount(0)
    await expect(detail.getByTestId('skill-detail-warnings')).toContainText('This skill includes scripts or executable files.')
    await expect(detail.getByRole('button', { name: 'View source of Pdf' })).toBeVisible()
    if (shots) await window.screenshot({ path: join(shots, 'skl02-preview-official.png') })

    // AC: the preview downloaded to a temp folder only; the skills folders are unchanged
    const previews = join(tmp, 'nexgile-skill-previews')
    const folders = readdirSync(previews)
    expect(folders).toHaveLength(1)
    expect(readFileSync(join(previews, folders[0]!, 'scripts', 'fill.py'), 'utf-8')).toBe('print("fill")\n')
    expect(existsSync(join(profile.configDir, 'skills'))).toBe(false)
    expect(listDir(join(workspaceRoot(profile.configDir), 'skills'))).toEqual(skillsBefore)

    // An unverified community skill says so
    await detail.getByRole('button', { name: 'Back to marketplace' }).click()
    await tab(window, 'Community').click()
    await row(window, 'Meeting Notes').getByRole('button', { name: 'View details for Meeting Notes' }).click()
    await expect(detail.getByTestId('skill-md')).toContainText('# Meeting notes')
    await expect(detail.getByTestId('skill-detail-unverified')).toContainText('Unverified community skill')
    await expect(detail.getByTestId('skill-detail-unverified')).toContainText('The source does not vouch for this skill.')
    await expect(detail.getByTestId('skill-detail-scripts')).toHaveCount(0)
    await expect(detail.getByTestId('skill-detail-meta')).toHaveText('by someone · from Smithery · No license declared')
    await expect(detail.getByTestId('skill-detail-files-summary')).toHaveText(/^2 files, /)
    if (shots) await window.screenshot({ path: join(shots, 'skl02-preview-community.png') })

    // A failed preview says why and offers Retry
    delete sources.repos['someone/meeting-notes']
    await detail.getByRole('button', { name: 'Back to marketplace' }).click()
    await row(window, 'Meeting Notes').getByRole('button', { name: 'View details for Meeting Notes' }).click()
    await expect(detail.getByText('The preview could not be loaded.')).toBeVisible()
    await expect(detail.getByTestId('skills-marketplace-error')).toHaveAttribute('data-error-code', 'not_found')
    sources.repos['someone/meeting-notes'] = { 'SKILL.md': NOTES_MD }
    await detail.getByRole('button', { name: 'Retry' }).click()
    await expect(detail.getByTestId('skill-md')).toContainText('# Meeting notes')
    expect(existsSync(join(profile.configDir, 'skills'))).toBe(false)
  } finally {
    await sources.close()
  }
})
