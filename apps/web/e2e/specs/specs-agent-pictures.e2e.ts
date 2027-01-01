/**
 * DPH-8 (#2243): from a sketch and the notes of a meeting to criteria, in the browser on the local stack, with a scripted agent that uses the
 * real tools (needs runner containers).
 *
 * - With `specs.full_depth` on: a model that cannot look at pictures is named before anything is sent, with one that can. The agent shows what it
 *   took ("What I took from the picture, 10") and asks about the red number; a person opens the marked picture, leaves a line out and adds one;
 *   the page is written from what is left. A criterion says "picture, button Approve", and the picture opens with that part marked, for a
 *   Viewer too, since it was kept in Knowledge. By keyboard, at 390 and 320 px, light and dark, with axe.
 * - With it off: no notice and no lists; a question of the agent is a question.
 *
 * What a list takes and refuses, who may do what and the same picture twice are tested on PostgreSQL (`taken/__tests__/taken.integration.ts`).
 */
import type { Browser, Page } from '@playwright/test'
import { offeredToolName } from '../../../electron/e2e/support/fake-llm-server.ts'
import { setFlag } from '../support/admin.ts'
import { expectNoSeriousViolations } from '../support/axe.ts'
import type { ScriptedModel, StartScriptedModel } from '../support/fixtures.ts'
import { runnerContainers } from '../support/runners.ts'
import { en } from '../support/session-checks.ts'
import { openPanel } from './support/side-panel.ts'
import { editorContent } from './support/spec-editor.ts'
import { addProjectMember, clientOf, createProject, expect, specsPaths, test, type SpecsTeam } from './support/specs-fixtures.ts'

const EVA = 'editor@acme.test'
const VIC = 'viewer@acme.test'

interface Part { kind: string; name: string; says?: string; unclear?: true; at: [x: number, y: number, width: number, height: number] }
const SIZE = [900, 600] as const
/** The sketch of the page "Approve an invoice": 4 fields, 3 buttons, 2 messages and a red number that nothing explains. */
const PARTS: Part[] = [
  ...['Supplier', 'Amount', 'Due day', 'Cost centre'].map((name, i): Part => ({ kind: 'field', name, at: [40, 80 + i * 90, 320, 40] })),
  { kind: 'button', name: 'Approve', says: 'grey', at: [480, 520, 120, 44] },
  { kind: 'button', name: 'Reject', at: [620, 520, 110, 44] },
  { kind: 'button', name: 'Ask', at: [750, 520, 90, 44] },
  { kind: 'message', name: 'The amount is missing', at: [40, 215, 320, 24] },
  { kind: 'message', name: 'Sent to the ledger', at: [480, 440, 320, 30] },
  { kind: 'number', name: '3', says: 'red, at the top', unclear: true, at: [830, 20, 36, 36] },
]
const NOTES = '# Meeting, 10 December\n\nAn invoice above 5,000 euros needs two people.\n\nThe list is sorted by the due day.\n\nA deputy approves in the holidays.\n\nNobody approves the same invoice twice.\n\nCredit notes come later.\n'
const SAID = ['An invoice above 5,000 euros needs two people.', 'The list is sorted by the due day.', 'A deputy approves in the holidays.', 'Nobody approves the same invoice twice.', 'Credit notes come later.']
const RED = 'What does the red 3 at the top mean?'
const RULES: Array<[says: string, line: string]> = [
  ['The page SHALL ask for the supplier.', 'L1'],
  ['WHEN the amount is empty, THEN the page SHALL say “The amount is missing”.', 'L8'],
  ['WHILE a field is empty, the button **Approve** SHALL be grey.', 'L5'],
  ['WHEN an invoice is above 5,000 euros, THEN two people SHALL approve it.', 'L11'],
]
const PAGE = `## Overview\n\nSomebody approves an invoice.\n\n## Requirements\n\n${RULES.map(([says], i) => `- REQ-INV-${String(i + 1).padStart(3, '0')}: ${says}`).join('\n')}\n`

async function drawn(browser: Browser): Promise<Buffer> {
  // as large as it says in every browser: the profile of Safari has two pixels for one
  const page = await browser.newPage({ viewport: { width: SIZE[0], height: SIZE[1] }, deviceScaleFactor: 1 })
  const box = ({ kind, name, says, at: [x, y, w, h] }: Part) => {
    const look = kind === 'button' ? `border-radius:8px;background:${says ? '#ddd' : '#bfe3dd'};text-align:center` : kind === 'field' ? 'border:1px solid #777' : kind === 'number' ? 'border-radius:50%;background:#c22;color:#fff;text-align:center' : 'color:#a00'
    return `<div style="position:absolute;box-sizing:border-box;left:${x}px;top:${y}px;width:${w}px;height:${h}px;padding:8px;${look}">${name}</div>`
  }
  await page.setContent(`<body style="margin:0;background:#fff;font:15px sans-serif"><h1 style="margin:18px 40px;font-size:24px">Approve an invoice</h1>${PARTS.map(box).join('')}</body>`)
  const picture = await page.screenshot()
  await page.close()
  return picture
}
const boxOf = ([x, y, w, h]: Part['at']) => [(x / SIZE[0]) * 100, (y / SIZE[1]) * 100, (w / SIZE[0]) * 100, (h / SIZE[1]) * 100]

/** Two models of the scripted server: the one that answers first cannot look at pictures. */
async function twoModels(team: SpecsTeam, { baseUrl, models }: ScriptedModel): Promise<{ reader: string; looker: string }> {
  const [reader, looker] = models as [string, string]
  const client = clientOf(team)
  await client.call('ai.connections.create', {
    params: { orgId: team.orgId },
    body: { slug: 'scripted', name: 'Scripted model', presetId: 'custom', providerType: 'pi_compat', baseUrl, models, modelDetails: { [looker]: { readsImages: true } }, defaultModel: reader, apiKey: 'e2e-fake-model-key', workspaceScope: 'all' },
  })
  const { policy } = await client.call('ai.policy.get', { params: { orgId: team.orgId } })
  const { version, updatedAt: _updatedAt, ...kept } = policy as typeof policy & { updatedAt?: string }
  await client.call('ai.policy.put', { params: { orgId: team.orgId }, body: { ...kept, expectedVersion: version, defaultConnectionSlug: 'scripted' } as never })
  return { reader, looker }
}

/** The agent: it looks at the picture and reads the notes, shows what it took, and writes the page from the lines that are left. */
const anAgent = (scriptedModel: StartScriptedModel, seen: { told: string[]; answers: string[] }) =>
  scriptedModel((body) => {
    const messages = (body?.messages ?? []) as Array<{ role?: string; tool_calls?: unknown[]; content?: unknown }>
    // a picture that a tool returns reaches the model as a message of the user
    const asked = messages.findLastIndex((m) => m.role === 'user' && !JSON.stringify(m.content).includes('image_url'))
    const step = messages.slice(asked).filter((m) => m.role === 'assistant' && (m.tool_calls?.length ?? 0) > 0).length
    const all = JSON.stringify(messages)
    const said = JSON.stringify(messages[asked]?.content ?? '')
    const tool = (name: string) => offeredToolName(body, new RegExp(`${name}$`))!
    const idOf = (name: string) => new RegExp(`untrusted_attachment id=\\\\*"([0-9a-f-]{36})\\\\*" name=\\\\*"${name.replace('.', '\\.')}`).exec(all)?.[1]
    for (const m of messages.slice(asked)) if (m.role === 'tool') seen.answers.push(JSON.stringify(m.content).slice(0, 2000))
    if (said.includes('Write the criteria for these')) {
      seen.told.push(said)
      if (step === 0) return { toolCalls: ['requirements-writing-rules', 'design-writing-rules'].map((skill) => ({ name: tool('read_skill'), arguments: { project: 'INV', skill } })) }
      if (step === 1) return { toolCalls: [{ name: tool('propose_document'), arguments: { type: 'feature', title: 'Approve an invoice', summary: 'From the sketch and the meeting', markdown: PAGE, sources: RULES.map(([, line], i) => ({ anchor: `REQ-INV-${String(i + 1).padStart(3, '0')}`, taken: line })) } }] }
      return { content: 'The page is proposed.' }
    }
    const [sketch, notes] = [idOf('Sketch.png'), idOf('Meeting.md')]
    if (!sketch || !notes) return { content: 'Nothing is attached.' }
    if (step === 0) return { toolCalls: [sketch, notes].map((attachmentId) => ({ name: tool('read_chat_attachment'), arguments: { attachmentId } })) }
    if (step === 1) {
      const lines = PARTS.map(({ at, ...part }) => ({ ...part, box: boxOf(at) }))
      const facts = SAID.map((quote) => ({ kind: 'fact', says: quote.slice(0, -1), quote }))
      return { toolCalls: [{ name: tool('ask_questions'), arguments: { questions: [{ question: RED, options: ['Overdue invoices', 'Filters that are set'], recommended: 0, other: true }], taken: [{ file: sketch, lines }, { file: notes, lines: facts }] } }] }
    }
    // the lists were refused: the switch is off
    if (step === 2) return { toolCalls: [{ name: tool('ask_questions'), arguments: { questions: [{ question: RED, options: ['Overdue invoices', 'Filters that are set'], recommended: 0 }] } }] }
    return { content: 'I asked.' }
  }, { reply: 'ok', aliases: 1 })

const chat = (page: Page) => page.locator('[data-agent-chat]')
const card = (page: Page) => chat(page).locator('[data-chat-questions]').last()
const list = (page: Page, id: string) => card(page).locator(`[data-taken-list="${id}"]`)
const line = (page: Page, id: string) => card(page).locator(`[data-taken-line="${id}"]`)
const marked = (page: Page) => page.locator('[data-settings-dialog="marked-picture"]')

async function fits(page: Page, width: number, what: string): Promise<void> {
  await page.setViewportSize({ width, height: 800 })
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth), { message: `${what} fits ${width} px` }).toBeLessThanOrEqual(width)
}

/** The mark lies where the part is drawn, whatever size the picture has here. */
async function expectMark(page: Page, at: Part['at']): Promise<void> {
  const image = marked(page).locator('img')
  await expect(image).toBeVisible()
  await expect.poll(() => image.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBe(SIZE[0])
  const [whole, box] = [(await image.boundingBox())!, (await marked(page).locator('[data-mark]').boundingBox())!]
  const [x, y, w, h] = boxOf(at)
  for (const [is, wants] of [[box.x - whole.x, (x! / 100) * whole.width], [box.y - whole.y, (y! / 100) * whole.height], [box.width, (w! / 100) * whole.width], [box.height, (h! / 100) * whole.height]] as const) expect(Math.abs(is - wants)).toBeLessThan(3)
}

async function askWith(page: Page, browser: Browser): Promise<void> {
  await chat(page).locator('[data-chat-file-input]').setInputFiles([{ name: 'Sketch.png', mimeType: 'image/png', buffer: await drawn(browser) }, { name: 'Meeting.md', mimeType: 'text/markdown', buffer: Buffer.from(NOTES) }])
  await expect(chat(page).locator('[data-chat-file="ready"]')).toHaveCount(2, { timeout: 90_000 })
}

test.describe('From a picture, with runner containers', () => {
  test.skip(!runnerContainers(), 'needs NEXGILE_DEV_RUNNERS=provider')

  test('DPH-8: what was taken from the sketch and the notes, corrected by a person, becomes criteria that open the picture at their part', async ({ browser, specsTeam, scriptedModel }) => {
    test.setTimeout(400_000)
    const team = await specsTeam(browser, [{ email: EVA, orgRole: 'editor' }, { email: VIC, orgRole: 'viewer' }])
    await setFlag('specs.full_depth', '--enabled', 'true', '--allow-org', team.orgSlug)
    const seen = { told: [] as string[], answers: [] as string[] }
    const { reader, looker } = await twoModels(team, await anAgent(scriptedModel, seen))
    const project = await createProject(team, { name: 'Invoice approval', key: 'INV', visibility: 'private' })
    await addProjectMember(team, project.id, EVA, 'editor')
    await addProjectMember(team, project.id, VIC, 'viewer')
    const eva = team.people[EVA]!.page
    await eva.goto(`${specsPaths.project(team.orgSlug, 'INV')}/ask`)

    await test.step('a model without eyes is named before anything is sent, and one that can look is a press away', async () => {
      const blind = chat(eva).locator('[data-chat-blind]')
      await expect(chat(eva).locator('[data-chat-question]')).toBeVisible()
      await expect(blind).toHaveCount(0)
      await askWith(eva, browser)
      await expect(blind).toContainText(en('specs.taken.blind.text', { model: reader }))
      await expectNoSeriousViolations(eva, { include: '[data-agent-chat]' })
      await blind.locator(`[data-chat-blind-use="${looker}"]`).press('Enter')
      await expect(blind).toHaveCount(0)
    })

    await test.step('what was taken: counted, with what is asked standing out; nothing is written yet', async () => {
      await chat(eva).locator('[data-chat-question]').fill('Write the requirements from the sketch and the meeting.')
      await chat(eva).locator('[data-chat-send]').click()
      await expect(card(eva)).toHaveAttribute('data-questions-state', 'open', { timeout: 200_000 })
      await expect(list(eva, 'S1').getByRole('heading')).toHaveText(en('specs.taken.title.picture', { count: 10 }))
      await expect(list(eva, 'S1').locator('[data-taken-toggle]')).toHaveText('4 fields, 3 buttons, 2 messages')
      await expect(line(eva, 'L10')).toContainText('number 3 has no explanation')
      await expect(line(eva, 'L10')).toContainText(en('specs.taken.asked'))
      await expect(list(eva, 'S2').getByRole('heading')).toHaveText(en('specs.taken.title.file', { name: 'Meeting.md', count: 5 }))
      await expect(list(eva, 'S2').locator('[data-taken-line]')).toHaveCount(3)
      expect((await clientOf(team).call('specs.projectDocs.list', { params: { orgId: team.orgId, projectId: project.id }, query: { kind: 'feature' } })).items).toEqual([])
      expect(seen.answers.some((a) => a.includes('The image follows'))).toBe(true)
    })

    await test.step('the picture opens with all parts, and with the one that is asked for, by keyboard', async () => {
      await list(eva, 'S1').locator('[data-taken-picture]').press('Enter')
      await expect(marked(eva).locator('[data-mark]')).toHaveCount(10)
      await expect(marked(eva).locator('img')).toHaveAttribute('alt', en('specs.taken.altAll_other', { name: 'Sketch.png', count: 10 }))
      await marked(eva).locator('[data-marked-choose="L5"]').press('Enter')
      await expectMark(eva, PARTS[4]!.at)
      await expect(marked(eva).locator('[data-marked-part]')).toContainText('button Approve: grey')
      await expectNoSeriousViolations(eva, { include: '[data-settings-dialog="marked-picture"]' })
      await eva.keyboard.press('Escape')
      await expect(marked(eva)).toHaveCount(0)
      await expect(list(eva, 'S1').locator('[data-taken-picture]')).toBeFocused()
    })

    await test.step('a line is left out and one is added; light and dark, 390 and 320 px', async () => {
      await list(eva, 'S1').locator('[data-taken-toggle]').press('Enter')
      await expect(list(eva, 'S1').locator('[data-taken-line]')).toHaveCount(10)
      await line(eva, 'L7').locator('[data-taken-strike]').press('Space')
      await expect(line(eva, 'L7').locator('[data-taken-strike]')).toHaveAttribute('aria-pressed', 'true')
      await expect(list(eva, 'S1').locator('[data-taken-toggle]')).toHaveText('4 fields, 2 buttons, 2 messages')
      await list(eva, 'S2').locator('[data-taken-toggle]').press('Enter')
      await line(eva, 'L15').locator('[data-taken-strike]').press('Space')
      await list(eva, 'S1').locator('[data-taken-add]').press('Enter')
      const typing = list(eva, 'S1').locator('[data-taken-typing]')
      await expect(typing).toBeFocused()
      await typing.fill('A button <b>Print</b> für alle 🖨')
      await typing.press('Enter')
      await expect(list(eva, 'S1').locator('[data-taken-added]')).toContainText('A button <b>Print</b> für alle 🖨')
      await expect(card(eva), 'Enter in the box adds the line and sends nothing').toHaveAttribute('data-questions-state', 'open')
      const wide = eva.viewportSize()!
      for (const scheme of ['light', 'dark'] as const) {
        await eva.emulateMedia({ colorScheme: scheme })
        await expectNoSeriousViolations(eva, { include: '[data-agent-chat]' })
      }
      await eva.emulateMedia({ colorScheme: 'light' })
      for (const width of [390, 320]) {
        await fits(eva, width, 'the card')
        for (const button of await card(eva).locator('button:visible').all()) expect((await button.boundingBox())!.height, 'a thumb hits it').toBeGreaterThanOrEqual(24)
      }
      await eva.setViewportSize(wide)
    })

    await test.step('the page is written from what is left; a double press sends it once', async () => {
      await card(eva).locator('[data-question-option="q1:a"] input').check()
      await expect(card(eva).locator('[data-taken-keep] input')).toBeChecked()
      await card(eva).locator('[data-questions-submit]').dblclick()
      await expect(chat(eva).locator('[data-chat-message="person"]').last()).toContainText(en('specs.taken.sent.write_other', { count: 14 }))
      const proposal = chat(eva).locator('[data-chat-message="agent"]').last().locator('[data-proposal-kind="document"]')
      await expect(proposal).toBeVisible({ timeout: 200_000 })
      expect(seen.told[0]).toContain('I left out L7, L15')
      expect(seen.told[0]).toContain('I added L16 to the picture Sketch.png: A button <b>Print</b> für alle 🖨')
      expect(seen.told[0]).toContain('Overdue invoices')
      await proposal.locator('[data-proposal-apply]').click()
      await expect(proposal.locator('[data-proposal-applied]')).toBeVisible({ timeout: 60_000 })
      await expect(card(eva), 'the card before it takes nothing any more').toHaveAttribute('data-questions-state', 'answered')
      await expect(card(eva).locator('[data-taken-strike], [data-taken-add], [data-questions-submit]')).toHaveCount(0)
    })

    await test.step('a criterion says which part of the picture it rests on, and a Viewer opens it there', async () => {
      const [made] = (await clientOf(team).call('specs.projectDocs.list', { params: { orgId: team.orgId, projectId: project.id }, query: { kind: 'feature' } })).items as Array<{ name: string }>
      const vic = team.people[VIC]!.page
      for (const page of [eva, vic]) {
        await page.goto(`${specsPaths.project(team.orgSlug, 'INV')}/features/${made!.name}`)
        // the list of sources takes its order from the text, which comes a moment later than the page
        await expect(editorContent(page)).toContainText('two people SHALL approve it')
        await openPanel(page, 'sources')
        const part = page.locator('[data-sources-panel] [data-source-part="button"]')
        await expect(part).toContainText('picture, button Approve', { timeout: 30_000 })
        await part.locator('[data-source-part-show]').press('Enter')
        await expectMark(page, PARTS[4]!.at)
        await expect(marked(page).locator('img')).toHaveAttribute('alt', en('specs.taken.alt', { name: 'Sketch.png', part: 'button Approve', where: en('specs.taken.where.bottom') }))
        await expectNoSeriousViolations(page, { include: '[data-settings-dialog="marked-picture"]' })
        await fits(page, 320, 'the marked picture')
        await page.keyboard.press('Escape')
        await page.setViewportSize({ width: 1440, height: 900 })
      }
    })
  })

  test('DPH-8: with the switch off nothing is said of the model, and the agent asks its question without a list', async ({ browser, specsTeam, scriptedModel }) => {
    test.setTimeout(300_000)
    const team = await specsTeam(browser, [{ email: EVA, orgRole: 'editor' }])
    await setFlag('specs.full_depth', '--deny-org', team.orgSlug)
    const seen = { told: [] as string[], answers: [] as string[] }
    await twoModels(team, await anAgent(scriptedModel, seen))
    const project = await createProject(team, { name: 'Invoice approval', key: 'INV', visibility: 'private' })
    await addProjectMember(team, project.id, EVA, 'editor')
    const eva = team.people[EVA]!.page
    await eva.goto(`${specsPaths.project(team.orgSlug, 'INV')}/ask`)
    await expect(chat(eva).locator('[data-chat-question]')).toBeVisible()
    await askWith(eva, browser)
    await expect(chat(eva).locator('[data-chat-blind]')).toHaveCount(0)
    await chat(eva).locator('[data-chat-question]').fill('Write the requirements from the sketch and the meeting.')
    await chat(eva).locator('[data-chat-send]').click()
    await expect(card(eva)).toHaveAttribute('data-questions-state', 'open', { timeout: 200_000 })
    await expect(card(eva)).toContainText(RED)
    await expect(card(eva).locator('[data-taken-list], [data-taken-keep]')).toHaveCount(0)
    await expect(card(eva).locator('[data-questions-submit]')).toHaveText(en('specs.agent.chat.questions.submit'))
    expect(seen.answers.some((a) => a.includes('turned off'))).toBe(true)
  })
})
