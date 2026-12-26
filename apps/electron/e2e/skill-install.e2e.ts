/**
 * SKL-03 (#180): install, update, uninstall and Add from GitHub URL.
 *
 * GitHub is faked by a local server whose repositories the test edits. In the Skills
 * Marketplace preview a skill installs to Folder (the session's trusted folder, called Project in the issue) and shows
 * "Installed (Folder)"; editing it marks it Modified locally, and Update asks "Discard
 * local changes?" first; a same-named skill that did not come from the marketplace is
 * refused with the conflict message; a GitHub folder link opens the preview and installs
 * only that folder; Uninstall asks first and removes it.
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { expect, test } from './support/fixtures'
import { startFakeLlmServer, type FakeLlmServer } from './support/fake-llm-server'
import { sendPrompt, setUpFakeModel, startNewSession } from './support/chat'
import { startFakeSkillSources } from './support/fake-skill-sources'
import { trustFolder } from './support/trust'

let llm: FakeLlmServer

test.beforeEach(async () => {
  llm = await startFakeLlmServer({ reply: 'ok' })
})

test.afterEach(async () => {
  await llm.close()
})

const PDF_MD = '---\nname: pdf\ndescription: Read, merge and fill PDF files\nlicense: Apache-2.0\n---\n\n# PDF\n\nUse pypdf.\n'
const DOCX_MD = '---\nname: docx\ndescription: Word documents\n---\n\n# DOCX\n'
const NOTES_MD = '---\nname: notes\ndescription: Takes meeting notes\n---\n\n# Notes\n'
const MOD = process.platform === 'darwin' ? 'Meta' : 'Control'
const shots = process.env.SKL03_SCREENSHOTS

async function openMarketplace(window: Page): Promise<void> {
  await window.keyboard.press(`${MOD}+Shift+P`)
  const input = window.getByTestId('command-palette').getByRole('combobox')
  await expect(input).toBeFocused()
  await window.keyboard.type('Browse Skills Marketplace')
  await expect(window.getByTestId('command-palette').getByRole('option').first()).toContainText('Browse Skills Marketplace')
  await window.keyboard.press('Enter')
  await expect(window.getByRole('heading', { name: 'Skills Marketplace' })).toBeVisible()
}

const row = (window: Page, name: string) => window.getByTestId('skills-marketplace-entry').filter({ has: window.getByText(name, { exact: true }) })
const tab = (window: Page, name: string | RegExp) => window.getByRole('radiogroup', { name: 'Marketplace view' }).getByRole('radio', { name })
const listDir = (dir: string) => (existsSync(dir) ? readdirSync(dir).sort() : [])

test('Skills Marketplace install: Folder scope, Modified locally + Update, conflict, Add from GitHub URL, Uninstall', async ({ launch, profile }) => {
  test.setTimeout(240_000)
  const sources = await startFakeSkillSources({
    'anthropics/skills': {
      'skills/pdf/SKILL.md': PDF_MD,
      'skills/pdf/scripts/fill.py': 'print("fill")\n',
      'skills/docx/SKILL.md': DOCX_MD,
    },
    'someone/toolbox': {
      'README.md': '# Toolbox\n',
      'skills/notes/SKILL.md': NOTES_MD,
      'skills/notes/template.md': '- [ ] item\n',
      'skills/other/SKILL.md': '---\nname: other\ndescription: Not this one\n---\n',
    },
  })
  const tmp = join(profile.home, 'tmp')
  mkdirSync(tmp, { recursive: true })
  const project = join(profile.home, 'project')
  mkdirSync(project, { recursive: true })
  // NAM-06: installs go to the config folder's skills and the folder's .nexgile/skills;
  // the older ~/.agents/skills is still read
  const globalSkills = join(profile.configDir, 'skills')
  const projectSkills = join(project, '.nexgile', 'skills')
  const olderGlobalSkills = join(profile.home, '.agents', 'skills')
  try {
    const { window } = await launch({ env: { ...sources.env(), TMPDIR: tmp, TEMP: tmp, TMP: tmp } })
    await setUpFakeModel(window, llm)

    // A session in a trusted project folder: the target of a Project install
    await trustFolder(window, project)
    const workspacesDir = join(profile.configDir, 'workspaces')
    const [workspaceSlug] = readdirSync(workspacesDir)
    const workspaceConfigPath = join(workspacesDir, workspaceSlug!, '.nexgile', 'config.json')
    const workspaceConfig = JSON.parse(readFileSync(workspaceConfigPath, 'utf-8'))
    workspaceConfig.defaults = { ...(workspaceConfig.defaults ?? {}), workingDirectory: project }
    writeFileSync(workspaceConfigPath, JSON.stringify(workspaceConfig, null, 2))
    await startNewSession(window)
    await sendPrompt(window, 'hello')

    // A skill of the person's own, named like a catalog skill, in the older global folder
    mkdirSync(join(olderGlobalSkills, 'docx'), { recursive: true })
    writeFileSync(join(olderGlobalSkills, 'docx', 'SKILL.md'), '---\nname: docx\ndescription: My own docx skill\n---\n')

    await openMarketplace(window)
    const detail = window.getByTestId('skill-detail')
    const actions = detail.getByTestId('skill-install-actions')

    // AC: installing to the session's folder (Project in the issue, Folder in the UI since NAM-05) writes to its skills folder
    await row(window, 'Pdf').getByRole('button', { name: 'View details for Pdf' }).click()
    await expect(detail.getByTestId('skill-md')).toContainText('Use pypdf.')
    await actions.getByLabel('Install to').selectOption('project')
    await actions.getByRole('button', { name: 'Install', exact: true }).click()
    await expect(detail.getByTestId('skills-marketplace-installed-scope')).toHaveText('Installed (Folder)')
    await expect(actions.getByTestId('skill-installed-in')).toHaveText('Installed in Folder')
    await expect(actions.getByRole('button', { name: 'Up to date' })).toBeDisabled()
    expect(listDir(join(projectSkills, 'pdf'))).toEqual(['.nexgile-skill.json', 'SKILL.md', 'scripts'])
    expect(readFileSync(join(projectSkills, 'pdf', 'SKILL.md'), 'utf-8')).toBe(PDF_MD)
    expect(existsSync(join(globalSkills, 'pdf'))).toBe(false)
    if (shots) await window.screenshot({ path: join(shots, 'skl03-installed-project.png') })
    await detail.getByRole('button', { name: 'Back to marketplace' }).click()
    await expect(row(window, 'Pdf').getByTestId('skills-marketplace-installed')).toHaveText('Installed (Folder)')

    // AC: installing over a same-named skill that is not from the marketplace is refused
    await row(window, 'Docx').getByRole('button', { name: 'View details for Docx' }).click()
    await expect(detail.getByTestId('skill-md')).toContainText('# DOCX')
    await actions.getByRole('button', { name: 'Install', exact: true }).click()
    const conflict = actions.getByTestId('skills-marketplace-error')
    await expect(conflict).toHaveAttribute('data-error-code', 'conflict')
    await expect(conflict).toContainText('A skill named "docx" already exists in global skills and was not installed from the marketplace. It was left untouched.')
    expect(readFileSync(join(olderGlobalSkills, 'docx', 'SKILL.md'), 'utf-8')).toContain('My own docx skill')
    expect(listDir(join(olderGlobalSkills, 'docx'))).toEqual(['SKILL.md'])
    expect(existsSync(join(globalSkills, 'docx'))).toBe(false)
    if (shots) await window.screenshot({ path: join(shots, 'skl03-conflict.png') })
    await detail.getByRole('button', { name: 'Back to marketplace' }).click()

    // AC: editing an installed skill shows Modified locally; Update asks "Discard local changes?"
    writeFileSync(join(projectSkills, 'pdf', 'SKILL.md'), `${PDF_MD}\nMy own note.\n`)
    sources.repos['anthropics/skills']!['skills/pdf/SKILL.md'] = PDF_MD.replace('Use pypdf.', 'Use pdfplumber.')
    await tab(window, /^Installed/).click()
    const installs = window.getByTestId('skills-marketplace-installs')
    const pdfInstall = installs.getByTestId('skills-marketplace-install-row').filter({ hasText: 'Pdf' })
    await expect(pdfInstall.getByTestId('skills-marketplace-modified')).toHaveText('Modified locally')
    await installs.getByRole('button', { name: 'Check for updates' }).click()
    await expect(pdfInstall.getByTestId('skills-marketplace-update-available')).toHaveText('Update available')
    await expect(window.getByText('Updates available: 1', { exact: true })).toBeVisible()
    // A check that GitHub's limit stops says so, and what the last one found stays
    sources.rateLimited = true
    await installs.getByRole('button', { name: 'Check for updates' }).click()
    await expect(window.getByText('Could not check some skills: 1', { exact: true })).toBeVisible()
    await expect(window.getByText(/^Pdf: GitHub's hourly request limit .* The limit resets at /)).toBeVisible()
    await expect(pdfInstall.getByTestId('skills-marketplace-update-available')).toHaveText('Update available')
    await expect(window.getByText('All skills from the marketplace are up to date')).toHaveCount(0)
    sources.rateLimited = false
    await expect(pdfInstall.getByTestId('skills-marketplace-installed-scope')).toHaveText('Installed (Folder)')
    // …and the session's skill list has it as a project skill
    await expect(window.getByTestId('skills-marketplace-installed-entry').filter({ hasText: 'Read, merge and fill PDF files' })).toHaveAttribute('data-scope', 'project')
    if (shots) await window.screenshot({ path: join(shots, 'skl03-installed-tab.png') })
    await pdfInstall.click()
    await expect(detail.getByTestId('skill-md')).toContainText('Use pdfplumber.')
    await expect(detail.getByTestId('skills-marketplace-modified')).toBeVisible()
    await actions.getByRole('button', { name: 'Update', exact: true }).click()
    const discard = window.getByTestId('skill-modified-dialog')
    await expect(discard.getByRole('heading', { name: 'Discard local changes?' })).toBeVisible()
    if (shots) await window.screenshot({ path: join(shots, 'skl03-discard-dialog.png') })
    // Cancel keeps the edit
    await discard.getByRole('button', { name: 'Cancel' }).click()
    await expect(discard).toHaveCount(0)
    expect(readFileSync(join(projectSkills, 'pdf', 'SKILL.md'), 'utf-8')).toContain('My own note.')
    await actions.getByRole('button', { name: 'Update', exact: true }).click()
    await discard.getByRole('button', { name: 'Discard and continue' }).click()
    await expect(actions.getByRole('button', { name: 'Up to date' })).toBeDisabled()
    await expect(detail.getByTestId('skills-marketplace-modified')).toHaveCount(0)
    expect(readFileSync(join(projectSkills, 'pdf', 'SKILL.md'), 'utf-8')).toBe(PDF_MD.replace('Use pypdf.', 'Use pdfplumber.'))
    await detail.getByRole('button', { name: 'Back to marketplace' }).click()

    // AC: a GitHub folder URL shows the preview, then installs only that folder
    await tab(window, 'Community').click()
    const addUrl = window.getByTestId('skills-marketplace-add-url')
    await addUrl.getByLabel('Add from GitHub URL').fill('https://gitlab.com/someone/toolbox')
    await addUrl.getByRole('button', { name: 'Add' }).click()
    await expect(addUrl.getByTestId('skills-marketplace-error')).toHaveAttribute('data-error-code', 'unsupported')
    await expect(addUrl.getByText('This link cannot be added.')).toBeVisible()
    await addUrl.getByLabel('Add from GitHub URL').fill('https://github.com/someone/toolbox/tree/main/skills/notes')
    await addUrl.getByRole('button', { name: 'Add' }).click()
    await expect(detail.getByTestId('skill-md')).toContainText('# Notes')
    await expect(detail.getByTestId('skill-detail-unverified')).toBeVisible()
    await expect(detail.getByTestId('skill-detail-files-summary')).toHaveText(/^2 files, /)
    if (shots) await window.screenshot({ path: join(shots, 'skl03-from-url.png') })
    await actions.getByRole('button', { name: 'Install', exact: true }).click()
    await expect(detail.getByTestId('skills-marketplace-installed-scope')).toHaveText('Installed (Global)')
    expect(listDir(globalSkills)).toEqual(['notes'])
    expect(listDir(join(globalSkills, 'notes'))).toEqual(['.nexgile-skill.json', 'SKILL.md', 'template.md'])

    // Uninstall asks first, then removes the folder
    await actions.getByRole('button', { name: 'Uninstall' }).click()
    const confirm = window.getByTestId('skill-uninstall-dialog')
    await expect(confirm).toContainText('Remove "notes" from your Global skills? Its folder will be deleted.')
    await confirm.getByRole('button', { name: 'Uninstall' }).click()
    await expect(actions.getByRole('button', { name: 'Install', exact: true })).toBeVisible()
    expect(listDir(globalSkills)).toEqual([])
    expect(listDir(olderGlobalSkills)).toEqual(['docx'])
    // The staging folder beside the skills folders is gone
    expect(existsSync(join(profile.configDir, '.skills-marketplace-tmp'))).toBe(false)
    expect(listDir(join(project, '.nexgile'))).toEqual(['skills'])

    // The repository is gone: the check says so, and the installed skill has no preview but can still be uninstalled
    delete sources.repos['anthropics/skills']
    writeFileSync(join(projectSkills, 'pdf', 'SKILL.md'), `${PDF_MD}\nMy own note.\n`)
    await detail.getByRole('button', { name: 'Back to marketplace' }).click()
    await tab(window, /^Installed/).click()
    await installs.getByRole('button', { name: 'Check for updates' }).click()
    await expect(window.getByText('Pdf: This skill could not be found. It may have been moved or removed.')).toBeVisible()
    await pdfInstall.click()
    await expect(detail.getByText('The preview could not be loaded.')).toBeVisible()
    await expect(actions.getByTestId('skill-installed-in')).toHaveText('Installed in Folder')
    await expect(actions.getByRole('button', { name: /^(Install|Update|Up to date)$/ })).toHaveCount(0)
    await expect(actions.getByLabel('Install to')).toHaveCount(0)
    if (shots) await window.screenshot({ path: join(shots, 'skl03-repository-gone.png') })
    await actions.getByRole('button', { name: 'Uninstall' }).click()
    await expect(confirm).toContainText('Remove "Pdf" from your Folder skills? Its folder will be deleted.')
    await confirm.getByRole('button', { name: 'Uninstall' }).click()
    await expect(discard).toBeVisible()
    expect(existsSync(join(projectSkills, 'pdf', 'SKILL.md'))).toBe(true)
    await discard.getByRole('button', { name: 'Discard and continue' }).click()
    await expect(actions).toHaveCount(0)
    expect(existsSync(join(projectSkills, 'pdf'))).toBe(false)
  } finally {
    await sources.close()
  }
})
