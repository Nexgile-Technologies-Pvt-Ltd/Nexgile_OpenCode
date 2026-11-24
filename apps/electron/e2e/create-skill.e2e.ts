/** Real Electron/tool lifecycle with a deterministic model; no account or user files are used. */
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { expect, test } from './support/fixtures'
import { lastMessageRole, lastUserText, offeredToolName, startFakeLlmServer, toolResultTexts } from './support/fake-llm-server'
import { completeOnboardingWithFakeLlm, composer, transcriptMessage } from './support/setup'

async function send(window: Page, text: string) {
  await composer(window).fill(text)
  await window.keyboard.press('Escape')
  await window.getByRole('button', { name: 'Send message' }).click()
}
async function settings(window: Page) {
  await window.getByRole('button', { name: 'Nexgile Code menu' }).click()
  await window.getByRole('menuitem', { name: 'Settings', exact: true }).hover()
  await window.getByRole('menuitem', { name: 'Skills', exact: true }).click()
  await expect(window.getByRole('heading', { name: 'Skills', exact: true })).toBeVisible()
}

for (const scope of ['project', 'global'] as const) {
  test(`create-skill: ${scope} draft, decline, approve, validate, list and invoke`, async ({ launch, profile }) => {
    test.setTimeout(300_000)
    const project = join(profile.home, 'chosen-project')
    const other = join(profile.home, 'workspace-default')
    mkdirSync(project, { recursive: true }); mkdirSync(other, { recursive: true })
    const slug = `test-${scope}-checklist`
    const target = join(scope === 'project' ? join(project, '.nexgile') : profile.configDir, 'skills', slug, 'SKILL.md')
    const content = `---\nname: ${slug}\ndescription: Use to produce the test checklist.\n---\n\n1. Reply with SKILL-INVOKED-${scope}.\n`
    const llm = await startFakeLlmServer({ reply: 'Ready.', respond: body => {
      if (!Array.isArray(body?.tools) || !body.tools.length) return undefined
      const user = lastUserText(body)
      const afterTool = lastMessageRole(body) === 'tool'
      const result = toolResultTexts(body).at(-1) ?? ''
      const validate = offeredToolName(body, /skill_validate$/)
      if (user.includes('<command name="create-skill">')) {
        if (!validate) return { content: 'ERROR: validation tool missing' }
        if (afterTool) return { content: `${result}\n\nSKILL-DRAFT\n\nDestination: ${target}\n\n\`\`\`markdown\n${content}\`\`\`\n\nMay I save this skill?` }
        return { toolCalls: [{ name: validate, arguments: { skillSlug: slug, skillPath: target, content } }] }
      }
      if (user.includes('DECLINE-CREATION')) return { content: 'DECLINED: no file was written.' }
      if (user.includes('APPROVE-CREATION')) {
        if (!afterTool) return { toolCalls: [{ name: 'write', arguments: { path: target, content } }] }
        if (result.includes('Saved skill validated and available')) return { content: `CREATION-COMPLETE\n${result}` }
        if (!validate) return { content: 'ERROR: validation tool missing' }
        return { toolCalls: [{ name: validate, arguments: { skillSlug: slug, skillPath: target } }] }
      }
      if (user.includes(`[skill:${slug}]`) || user.includes(`/${slug}`)) return { content: `SKILL-INVOKED-${scope}` }
      return undefined
    } })
    try {
      const { window, pageErrors } = await launch()
      await completeOnboardingWithFakeLlm(window, llm)
      const workspaces = join(profile.configDir, 'workspaces')
      const configFile = join(workspaces, readdirSync(workspaces)[0]!, '.nexgile', 'config.json')
      const config = JSON.parse(readFileSync(configFile, 'utf8'))
      config.defaults = { ...config.defaults, workingDirectory: project }
      writeFileSync(configFile, JSON.stringify(config))
      await window.locator('[data-tutorial="new-chat-button"]').click()
      await window.getByRole('button', { name: 'Trust folder' }).click()
      await expect(window.getByRole('button', { name: 'Trust folder' })).toHaveCount(0)
      // Settings must preserve this chat's folder even after the workspace default changes.
      config.defaults.workingDirectory = other
      writeFileSync(configFile, JSON.stringify(config))
      await settings(window)
      await window.getByRole('button', { name: 'Add Skill' }).click()
      await window.getByText('Describe it and let Nexgile write it', { exact: true }).click()
      await window.getByTestId('create-skill-dialog').locator('textarea').fill(`${scope === 'global' ? '--global ' : '--from-chat '}Create ${slug} from the checklist workflow.`)
      await window.getByRole('button', { name: 'Open in chat', exact: true }).click()
      await expect(composer(window)).toContainText('/create-skill')
      await window.getByRole('button', { name: /^Permissions:/ }).click()
      await window.getByRole('option', { name: /^Bypass permissions(?![a-z])/ }).click()
      await window.getByRole('button', { name: 'Send message' }).click()
      await expect(transcriptMessage(window, 'SKILL-DRAFT')).toBeVisible({ timeout: 90_000 })
      await expect(transcriptMessage(window, 'Skill draft and target validated')).toBeVisible()
      expect(existsSync(target)).toBe(false)
      const request = llm.requests.find(r => lastUserText(r.body).includes('<command name="create-skill">'))
      expect(lastUserText(request!.body)).toContain(join(project, '.nexgile', 'skills'))
      await send(window, 'DECLINE-CREATION. Do not save it yet.')
      await expect(transcriptMessage(window, 'DECLINED')).toBeVisible()
      expect(existsSync(target)).toBe(false)
      await send(window, 'APPROVE-CREATION. Save the draft shown above.')
      await expect(transcriptMessage(window, 'CREATION-COMPLETE')).toBeVisible({ timeout: 90_000 })
      expect(readFileSync(target, 'utf8')).toBe(content)
      expect(existsSync(join(other, '.nexgile', 'skills', slug, 'SKILL.md'))).toBe(false)
      await settings(window)
      await expect(window.locator(`[data-skill-row="${slug}"]`)).toBeVisible()
      await window.keyboard.press('Escape')
      await send(window, `/${slug} Run the checklist.`)
      await expect(transcriptMessage(window, `SKILL-INVOKED-${scope}`)).toBeVisible({ timeout: 90_000 })
      const invocation = llm.requests.filter(r => r.body?.stream === true && Array.isArray(r.body?.tools) && r.body.tools.length > 0 && lastUserText(r.body).includes('Run the checklist.')).at(-1)
      expect(invocation).toBeDefined()
      expect(lastUserText(invocation!.body)).toContain(target)
      await window.screenshot({ path: test.info().outputPath(`create-skill-${scope}.png`) })
      expect(pageErrors).toEqual([])
    } finally { await llm.close() }
  })
}
