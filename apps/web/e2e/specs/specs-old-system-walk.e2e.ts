/**
 * The epic OLD (#1864): the demo system `policy-demo` and its handbook from 2009 through all seven steps of **What the old system does**, by
 * one person on one page, with runner containers and a scripted model that reads the real code and the real pages of the handbook.
 *
 * Read, sort (and settle what the agents do not agree about), write (one rule is wrong at first, and written again), check, compare in both
 * directions, grade by hand, publish; then two words are changed, everything that follows is still right, and it is published again. What
 * the page says is what stands in the Excel file, number by number.
 *
 * Once with nothing but the keyboard, where every button is reached with Tab, and once at 390 pixels, where nothing may be wider than the
 * screen. Afterwards Victor Viewer opens each step and is offered nothing that a viewer may not do.
 */
import { createHash, randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import type { Locator, Page } from '@playwright/test'
import type { OldSystemStepName } from '@nexgile/platform-client'
import { strFromU8, unzipSync } from 'fflate'
import { savedAt } from '../support/downloads.ts'
import { offeredToolName } from '../../../electron/e2e/support/fake-llm-server.ts'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { runnerContainers } from '../support/runners.ts'
import { en } from '../support/session-checks.ts'
import { sideways } from '../support/sideways.ts'
import { steady } from '../support/waits.ts'
import { shareConnection } from './support/chat-turns.ts'
import { pageTurn } from './support/design-page-agent.ts'
import { handbookAnswer, handbookPdf, rulesOf, titleOf, type HandbookRule } from './support/old-handbook.ts'
import { promptOf, ruleAnswer } from './support/rule-verdicts.ts'
import type { Body } from './support/scripted-prompt.ts'
import { addProjectMember, clientOf, createProject, expect, isInDepth, openShown, specsPaths, test, type SpecsTeam } from './support/specs-fixtures.ts'

const VIEWER = 'viewer@acme.test'
const KEY = 'POL'
const RULES = rulesOf('contracts')
/** The rule that the agent writes with a wrong number at first. */
const WRONG = RULES.find((r) => r.text.includes('14 days late'))!
const w = (key: string, values?: Record<string, string | number>) => en(`specs.oldSystem.${key}`, values)

const card = (page: Page, step: OldSystemStepName) => page.locator(`[data-old-step="${step}"]`)
const main = (page: Page, step: OldSystemStepName) => card(page, step).locator('[data-old-step-main]')
const work = (page: Page, step: OldSystemStepName) => page.locator(`[data-old-step-work="${step}"]`)
const next = (page: Page, what?: string) => page.locator(what === undefined ? '[data-old-next]' : `[data-old-next="${what}"]`)
const dialog = (page: Page) => page.locator('dialog[open]')
const fits = (page: Page, what: string) => expect.poll(() => sideways(page), { message: `${what} fits` }).toEqual([])

/** How somebody gets along on the page. */
interface Hand {
  press: (what: Locator) => Promise<void>
  tick: (what: Locator) => Promise<void>
  write: (where: Locator, text: string) => Promise<void>
  /** The second entry of a list, whose first one says that nothing is chosen. */
  choose: (where: Locator) => Promise<void>
}
function keyboardOnly(page: Page): Hand {
  /** With Tab, as somebody without a mouse; more than 300 presses would be no way to work. */
  const reach = async (what: Locator) => {
    await expect(what).toBeVisible()
    for (let i = 0; i < 300; i++) {
      if (await what.evaluate((el) => el === document.activeElement)) return
      const before = await page.evaluateHandle(() => document.activeElement)
      await page.keyboard.press('Tab')
      // behind the last button Tab goes on at the top; Firefox without its own bars stays where it is, so the test goes there itself
      await page.evaluate((last) => {
        if (last === document.activeElement && last !== document.body) (document.querySelector('dialog[open]') ?? document).querySelector<HTMLElement>('a[href], button:enabled')?.focus()
      }, before)
    }
    throw new Error(`Tab does not come to ${String(what)}`)
  }
  return {
    press: async (what) => (await reach(what), page.keyboard.press('Enter')),
    tick: async (what) => (await reach(what), page.keyboard.press('Space')),
    write: async (where, text) => {
      await reach(where)
      await page.keyboard.press('ControlOrMeta+a')
      await page.keyboard.type(text)
    },
    // the first press opens the list, on the entry that is chosen
    choose: async (where) => {
      await reach(where)
      for (const key of ['ArrowDown', 'ArrowDown', 'Enter']) await page.keyboard.press(key)
    },
  }
}
const pointer: Hand = {
  press: (what) => what.click(),
  tick: (what) => what.click(),
  write: (where, text) => where.fill(text),
  choose: async (where) => void (await where.selectOption({ index: 1 })),
}

/** The agents of all steps: one that sorts, one that writes, one that reads rules beside their code, and one that reads the handbook. */
function agent(documentOf: () => string) {
  const HARD = /REMIND|CHECK-AGE/
  return (body: { messages?: Array<{ role?: string; content?: unknown; tool_calls?: unknown[] }> } | undefined) => {
    const messages = body?.messages ?? []
    const text = messages.map((m) => (typeof m.content === 'string' ? m.content : JSON.stringify(m.content ?? ''))).join('\n').replaceAll('\\"', '"')
    // where Specs is in full depth a run also draws the map of the system, and writes a page for each part and the design of each feature
    if (text.includes('This answer completes the map of the system')) return { content: 'Looked.\n\n```json\n{ "parts": [] }\n```' }
    const design = pageTurn(body as Body, KEY)
    if (design) return design
    if (text.includes('This answer works on one area of a long run')) {
      const step = messages.filter((m) => m.role === 'assistant' && (m.tool_calls?.length ?? 0) > 0).length
      const [readSkill, propose] = [offeredToolName(body, /read_skill$/), offeredToolName(body, /propose_document$/)]
      if (step > 1 || !readSkill || !propose) return { content: 'The documents of this area are proposed.' }
      if (step === 0) return { toolCalls: ['requirements-writing-rules', 'design-writing-rules'].map((skill) => ({ name: readSkill, arguments: { project: KEY, skill } })) }
      const written = (r: HandbookRule) => (r === WRONG ? r.text.replace('14 days', '30 days') : r.text)
      const markdown = `## Requirements\n\n${RULES.map((r) => `- **${r.ref}** ${written(r)}`).join('\n')}\n`
      const evidence = RULES.map((r) => ({ rule: r.ref, path: r.code.path, lineFrom: r.code.lineFrom, lineTo: r.code.lineTo, quote: r.code.quote }))
      return { toolCalls: [{ name: propose, arguments: { type: 'feature', title: titleOf('contracts'), summary: 'What a contract costs, and when it ends', markdown, evidence } }] }
    }
    const checked = ruleAnswer(promptOf(body), (rule) => (rule.includes('30 days') ? { verdict: 'wrong', why: 'The code waits 14 days.' } : { verdict: 'agrees' }), (rule) => rule.replace('30 days', '14 days'))
    if (checked) return checked
    if (text.includes('This answer looks for features to put together')) return { content: 'Looked.\n\n```json\n{ "merges": [] }\n```' }
    const compared = handbookAnswer(promptOf(body), RULES.map((r) => ({ ...r, documentId: documentOf() })))
    if (compared) return compared
    const asked = [...text.matchAll(/<untrusted_code piece="(P\d+)" path="[^"]*" name="([^"]*)"/g)]
    if (asked.length === 0) return undefined
    const isThird = text.includes('<untrusted_reasons')
    const isRebuild = !isThird && !text.includes('about the business')
    const pieces = [...new Map(asked.map((m) => [m[1]!, m[2]!]))].map(([id, name]) =>
      HARD.test(name)
        ? { piece: id, kind: isThird ? 'mixed' : isRebuild ? 'technical' : 'business', why: 'It is hard to say.', ...(isThird ? { sure: false } : {}) }
        : { piece: id, kind: /CLOSE|OPEN|EXIT|cbl|asm|jcl/i.test(name) ? 'technical' : 'business', why: 'As it stands there.', ...(isThird ? { sure: true } : {}) },
    )
    return { content: `Read.\n\n\`\`\`code-kinds\n${JSON.stringify({ pieces })}\n\`\`\`` }
  }
}

/** The handbook of the insurer in the project's Knowledge, once its text is read. */
async function addHandbook(team: SpecsTeam, params: { orgId: string; projectId: string }): Promise<void> {
  const owner = clientOf(team)
  const bytes = Buffer.from(handbookPdf())
  const { folder } = await owner.call('specs.knowledge.project.folders.create', { params, body: { name: 'Old specs' } })
  const file = { name: 'Handbook 2009.pdf', contentType: 'application/pdf', sizeBytes: bytes.byteLength, sha256: createHash('sha256').update(bytes).digest('hex') }
  const { url, headers, objectId, fileId } = (await owner.call('specs.knowledge.project.upload', { params, body: { folderId: folder.id, files: [file] } }, { idempotencyKey: randomUUID() })).uploads[0]!
  const put = await fetch(url, { method: 'PUT', headers, body: new Uint8Array(bytes) })
  expect(put.ok, `the PUT answered ${put.status}`).toBe(true)
  await owner.call('objects.complete', { params: { orgId: params.orgId, objectId } })
  await expect.poll(async () => (await owner.call('specs.knowledge.get', { params: { orgId: params.orgId, fileId } })).file.status, { timeout: 60_000, intervals: [500] }).toBe('ready')
}

/** The sheets of a workbook of ours by their names: each row by its columns' titles. */
function sheetsOf(path: string): Map<string, Array<Record<string, string>>> {
  const files = unzipSync(new Uint8Array(readFileSync(path)))
  const plain = (xml: string) => xml.replaceAll('&lt;', '<').replaceAll('&gt;', '>').replaceAll('&quot;', '"').replaceAll('&apos;', "'").replaceAll('&amp;', '&')
  const names = [...strFromU8(files['xl/workbook.xml']!).matchAll(/<sheet [^>]*name="([^"]*)"/g)].map((m) => plain(m[1]!))
  return new Map(
    names.map((name, i) => {
      const rows = [...strFromU8(files[`xl/worksheets/sheet${i + 1}.xml`]!).matchAll(/<row [^>]*>([\s\S]*?)<\/row>/g)].map(([, cells]) =>
        Object.fromEntries([...cells!.matchAll(/<c r="([A-Z]+)\d+"[^>]*>([\s\S]*?)<\/c>/g)].map(([, column, value]) => [column!, plain(value!.replace(/<[^>]*>/g, ''))])),
      )
      const [titles = {}, ...others] = rows
      return [name, others.map((row) => Object.fromEntries(Object.entries(row).map(([column, value]) => [titles[column] ?? column, value])))]
    }),
  )
}

/** What can be pressed or written in a part of the page, beside links, filters, choices and what only opens or closes something. */
const pressable = (part: Locator) =>
  part.locator('button:not([aria-expanded]), textarea, input:not([type="radio"], [type="checkbox"])').evaluateAll((all) =>
    all.filter((one) => one.checkVisibility()).map((one) => (one.getAttribute('aria-label') ?? one.textContent ?? '').replace(/\s+/g, ' ').trim()),
  )

test.describe('The whole way of an old system, with runner containers', () => {
  test.skip(!runnerContainers(), 'needs NEXGILE_DEV_RUNNERS=provider')

  for (const way of ['with the keyboard only', 'at 390 pixels'] as const) {
    test(`OLD: from the code to the published rules, two words changed and published again, ${way}; then as a viewer`, async ({ browser, specsTeam, fakeGithub, scriptedModel, consoleGuard }) => {
      test.setTimeout(1_200_000)
      consoleGuard.allow(/ERR_NETWORK_CHANGED/)
      const team = await specsTeam(browser, [{ email: VIEWER, orgRole: 'viewer' }])
      for (const person of Object.values(team.people)) person.consoleGuard.allow(/ERR_NETWORK_CHANGED/)
      const client = clientOf(team)
      let documentId = ''
      await shareConnection(team, await scriptedModel(agent(() => documentId), { reply: 'ok' }))
      const project = await createProject(team, { name: 'Policy administration', key: KEY, visibility: 'private' })
      await addProjectMember(team, project.id, VIEWER, 'viewer')
      const params = { orgId: team.orgId, projectId: project.id }
      const { repositories } = await fakeGithub.installApp(team.org, { repositories: ['policy-demo'] })
      await client.call('specs.repositories.connect', { params, body: { gitRepositoryId: repositories[0]!.id } })
      await addHandbook(team, params)

      const page = team.owner.page
      const isPhone = way === 'at 390 pixels'
      if (isPhone) await page.setViewportSize({ width: 390, height: 844 })
      const { press, tick, write, choose } = isPhone ? pointer : keyboardOnly(page)
      const url = `${specsPaths.project(team.orgSlug, KEY)}/old-system`
      /** After each step: nothing is wider than the screen, and nobody is shut out. */
      const looks = async (what: string) => {
        await fits(page, what)
        await expectNoSeriousViolations(page, { include: 'main' })
      }
      /** What stands in the line on top; on a phone there is no room for it, and it is in the menu. */
      const pressOnTop = async (what: string) => {
        if (isPhone) await press(page.locator('[data-page-bar-menu]'))
        await press(isPhone ? page.getByRole('menuitem').and(page.locator(what)) : page.locator(what))
      }
      const system = async () => (await client.call('specs.oldSystem.get', { params })).system!

      // 1. read: the name, and the page follows by itself
      await openShown(page, team, url, page.locator('[data-empty-ways]'))
      await press(page.locator('[data-empty-ways]').getByRole('button'))
      await write(dialog(page).getByLabel(w('name.label')), 'Policies')
      await page.keyboard.press('Enter')
      await expect(card(page, 'read')).toHaveAttribute('data-state', 'done', { timeout: 120_000 })
      await expect(next(page, 'sort start')).toBeVisible({ timeout: 120_000 })
      await looks('reading')

      // 2. sort: what it may cost, and one press for each piece about which the agents do not agree
      await press(next(page).getByRole('button', { name: w('next.sort.button') }))
      await write(dialog(page).getByLabel(en('specs.recovery.budget.label')), '5')
      await page.keyboard.press('Enter')
      await expect(card(page, 'sort')).toHaveAttribute('data-state', 'needs_you', { timeout: 420_000 })
      const queue = page.locator('[data-piece-queue]')
      const pieces = Number(await queue.getAttribute('data-piece-queue'))
      expect(pieces).toBeGreaterThanOrEqual(1)
      await looks('the queue')
      for (let left = pieces; left > 0; left--) {
        // a press in the moment in which a piece appears was meant for the one before it
        await steady(() => queue.locator('[data-queue-piece]').getAttribute('data-queue-piece'), 350, { what: 'the piece' })
        await press(queue.locator('[data-decide="business"]'))
        await expect(left > 1 ? page.locator(`[data-piece-queue="${left - 1}"]`) : page.locator('[data-piece-queue-over]')).toBeVisible()
      }
      await expect(card(page, 'sort')).toHaveAttribute('data-state', 'done', { timeout: 30_000 })
      await expect(main(page, 'sort')).toHaveText(/^\d+%$/)

      // 3. write: an amount, the start, one document with all rules, and its text
      await press(next(page, 'write start').getByRole('button', { name: w('next.write.button') }))
      await write(page.locator('[data-recovery-amount]'), '20')
      await press(page.locator('[data-recovery-save]'))
      await expect(dialog(page)).toHaveCount(0)
      await expect(card(page, 'write')).toHaveAttribute('data-state', 'needs_you', { timeout: 600_000 })
      await looks('the rules that wait')
      // in full depth the run writes the pages of the design too (DGN-2): each waits to be made as the document with the rules does
      const create = page.locator('[data-recovery-area-press="create"]')
      for (let left = await create.count(); left > 0; left--) {
        await press(create.first())
        await press(page.locator('[data-recovery-create-confirm]'))
        await expect(page.locator('[data-recovery-created="1"]')).toBeVisible()
        await press(page.locator('[data-recovery-create-close]'))
        await expect(create).toHaveCount(left - 1)
      }
      const document = (await client.call('specs.features.tree', { params })).items.find((f) => f.title === titleOf('contracts'))!
      documentId = document.id
      // made in full depth, the document has its text at once (BIG-2); before, its text waits as suggestions
      if (!(await isInDepth(team))) {
        await press(next(page, 'write waits').getByRole('link', { name: w('next.accept') }))
        const review = page.locator('[data-review-dock]')
        await expect(review.locator('[data-dock-counter]')).toBeVisible({ timeout: 30_000 })
        await fits(page, 'the document')
        await press(page.locator('[data-change-card] [data-change-decision="accept"]').first())
        await expect(review.locator('[data-dock-all-decided]')).toBeVisible({ timeout: 30_000 })
        await page.goBack()
      }
      await expect(main(page, 'write')).toHaveText(String(RULES.length), { timeout: 60_000 })

      // 4. check: every rule was read beside its code already, the wrong one was written again before anybody saw it
      await expect(card(page, 'check')).toHaveAttribute('data-state', 'done', { timeout: 30_000 })
      await expect(main(page, 'check')).toHaveText(String(RULES.length))
      await press(card(page, 'check'))
      await expect(work(page, 'check').locator('[data-old-fact="again"] dd')).toHaveText('1')
      await looks('the check')

      // 5. compare with the handbook, in both directions
      await press(card(page, 'compare'))
      const handbook = page.locator('[data-old-handbook-form] select')
      await choose(handbook)
      await expect(handbook).not.toHaveValue('')
      await press(page.locator('[data-old-handbook-save]'))
      await expect(work(page, 'compare').locator('[data-old-fact="compared"]')).toBeVisible()
      await press(work(page, 'compare').locator('[data-old-step-more]'))
      await press(page.locator('[data-old-specs-start]'))
      await press(page.locator('[data-old-specs-save]'))
      await expect(page.locator('[data-old-specs-state="done"]')).toBeVisible({ timeout: 600_000 })
      await fits(page, 'the comparison')
      await openShown(page, team, `${url}?step=compare`, work(page, 'compare'))
      const differs = RULES.filter((r) => r.is !== 'same')
      await expect(page.locator('[data-old-kinds]')).toBeVisible({ timeout: 30_000 })
      const kinds = async () => Object.fromEntries(await page.locator('[data-old-kind]').evaluateAll((all) => all.map((one) => [one.getAttribute('data-old-kind')!, Number(one.getAttribute('data-old-kind-open'))] as const)))
      const bars = await kinds()
      expect(Object.entries(bars).filter(([kind]) => kind !== 'only_handbook').toSorted()).toEqual(Object.entries(Object.groupBy(differs, (r) => r.is)).map(([kind, all]) => [kind, all!.length] as [string, number]).toSorted())
      const differences = Object.values(bars).reduce((a, b) => a + b, 0)
      await expect(main(page, 'compare')).toHaveText(String(differences))
      await looks('the differences')
      // a person decides one of them: the code is right
      const decided = differs.find((r) => r.is === 'value')!
      await press(page.locator('[data-old-kind="value"]'))
      const difference = page.locator('[data-old-difference]').filter({ hasText: decided.text })
      await tick(difference.locator('[data-old-difference-choose]'))
      await press(page.locator('[data-old-difference-decide="code"]'))
      await write(dialog(page).getByLabel(en('specs.oldSpecs.difference.decide.reason')), 'The new law of 2013.')
      await press(dialog(page).locator('[data-old-difference-save]'))
      await expect(difference).toHaveCount(0)
      await looks('one is decided')
      await openShown(page, team, `${url}?step=compare`, work(page, 'compare'))
      await expect(main(page, 'compare')).toHaveText(String(differences - 1))

      // 6. experts: a sample that nobody chooses, here every rule, graded one by one
      await press(card(page, 'experts'))
      await press(page.locator('[data-sample-first]'))
      await tick(dialog(page).locator(`[data-sample-person="${team.owner.userId}"]`))
      await press(dialog(page).locator('[data-sample-draw]'))
      await expect(dialog(page)).toHaveCount(0)
      const graded = page.locator('[data-grade-rule]')
      for (let i = 0; i < RULES.length; i++) {
        await expect(graded.locator('[data-grade-code] a').first()).toBeVisible()
        const id = (await steady(() => graded.getAttribute('data-grade-rule'), 350, { what: 'the rule on the screen' }))!
        // its lines, who calls them, and what the handbook says of it: the same, something else, or nothing
        await expect(graded.locator('[data-grade-called], [data-uses-panel]').first()).toBeVisible({ timeout: 60_000 })
        await expect(graded.locator('[data-grade-handbook]')).toBeVisible()
        if (i === 0) await looks('a rule to grade')
        // one of them is not right
        await press(page.locator(`[data-grade="${i === 6 ? 'wrong' : 'right'}"]`))
        if (i < RULES.length - 1) await expect(graded).not.toHaveAttribute('data-grade-rule', id)
      }
      await expect(graded).toHaveCount(0)
      const right = Math.round(((RULES.length - 1) / RULES.length) * 100)
      await expect(page.locator('[data-sure-figure]')).toContainText(String(right))
      await looks('how sure one can be')
      // the page asks to look at what was not right: it is what the list shows first
      await expect(page.locator('[data-graded="not_right"] [data-graded-rule]')).toHaveCount(1)

      // 7. publish: what the page says is what the Excel file says
      const isPublished = async (number: number) => {
        await pressOnTop('[data-old-publish]')
        await expect(page.locator(`[data-publish-now="ready"] [data-publish-holds="${RULES.length}"]`)).toBeVisible({ timeout: 30_000 })
        await looks('the choice')
        const confirmed = await page.locator('[data-publish-confirmed]').getAttribute('data-publish-confirmed')
        await press(page.locator('[data-publish-save]'))
        const made = page.locator(`[data-publication="${number}"][data-state="ready"]`)
        await expect(made).toBeVisible({ timeout: 120_000 })
        const download = page.waitForEvent('download')
        await press(made.locator('[data-publish-file="excel"]'))
        const sheets = sheetsOf(await savedAt(await download))
        const now = await system()
        const stepOf = <S extends OldSystemStepName>(step: S) => now.steps.find((s): s is Extract<(typeof now.steps)[number], { step: S }> => s.step === step)!
        const rows = sheets.get('Rules')!
        const states = Object.groupBy(rows, (r) => r['State']!)
        expect(rows).toHaveLength(Number(await main(page, 'write').textContent()))
        expect(states['Confirmed by a person']?.length ?? 0).toBe(Number(confirmed))
        // all of them, also the one that a person decided
        expect(sheets.get('Differences from the handbook')!).toHaveLength(Number(await main(page, 'compare').textContent()) + 1)
        expect(sheets.get('Differences from the handbook')!.filter((r) => JSON.stringify(r).includes('The new law of 2013.'))).toHaveLength(1)
        expect(sheets.get('Sample')!).toHaveLength(RULES.length)
        // each rule with its code; those that the handbook says otherwise with the number of the difference
        expect(rows.every((r) => /^cobol\//.test(r['Code'] ?? r['Lines of code'] ?? ''))).toBe(true)
        expect(stepOf('write').numbers!.rules).toBe(rows.length)
        await looks('what is published')
        return rows
      }
      const before = await isPublished(1)
      expect(before.map((r) => r['Rule']).toSorted()).toEqual(RULES.map((r) => r.text).toSorted())

      // two words are changed, and what follows is still there: nobody pays for anything a second time
      const spent = (await system()).spentUsd
      await pressOnTop('[data-old-words]')
      const field = (name: 'from' | 'to', nth: number) => page.locator(`[data-words-field="${name}"]`).nth(nth)
      await write(field('from', 0), 'contract')
      await write(field('to', 0), 'policy')
      await press(page.locator('[data-words-more=""]'))
      await write(field('from', 1), 'reminder')
      await write(field('to', 1), 'warning')
      await tick(page.locator('[data-words-tick="grammar"]'))
      await expect(page.locator('[data-words-preview="ready"]')).toBeVisible()
      await looks('two words')
      await press(page.locator('[data-words-try=""]'))
      const [make, put] = (['make', 'put'] as const).map((name) => page.locator(`[data-words-${name}=""]`)) as [Locator, Locator]
      await expect(make.or(put)).toBeVisible({ timeout: 30_000 })
      // so few rules have the words that the trial can be all of them
      if (await make.isVisible()) await press(make)
      await expect(put).toBeVisible({ timeout: 30_000 })
      await press(put)
      await expect(page.locator('[data-words-change-state="done"]')).toBeVisible({ timeout: 60_000 })
      await looks('the words')
      // rules that a person confirmed have the new words as a suggestion: the person takes them
      const waiting = (await client.call('specs.suggestions.list', { params: { orgId: team.orgId, documentId }, query: { status: 'pending' } })).items
      for (const one of waiting) await client.call('specs.suggestions.accept', { params: { orgId: team.orgId, suggestionId: one.id } })
      const FORMS = { contracts: 'policies', contract: 'policy', Reminders: 'Warnings', reminders: 'warnings', reminder: 'warning' } as const
      const other = (text: string) => Object.entries(FORMS).reduce((words, [from, to]) => words.replaceAll(from, to), text)
      await expect
        .poll(async () => (await client.call('specs.featureRules.list', { params: { orgId: team.orgId, documentId } })).items.map((r) => r.text).toSorted(), { timeout: 60_000 })
        .toEqual(RULES.map((r) => other(r.text)).toSorted())
      await openShown(page, team, `${url}?step=check`, work(page, 'check'))
      await expect(main(page, 'check')).toHaveText(String(RULES.length), { timeout: 60_000 })
      for (const step of ['sort', 'write', 'check'] as const) await expect(card(page, step)).toHaveAttribute('data-state', 'done')
      // what somebody decided about a rule stays decided, although its words are others now
      await expect(main(page, 'compare')).toHaveText(String(differences - 1))
      expect((await system()).spentUsd).toBe(spent)
      const after = await isPublished(2)
      expect(after.map((r) => r['Rule']).toSorted()).toEqual(RULES.map((r) => other(r.text)).toSorted())
      await press(page.locator('[data-publication="2"] [data-publish-show]'))
      await expect(page.locator('[data-publication="2"] [data-publish-change="words"]').first()).toBeVisible()

      // Victor Viewer sees each step, and is offered nothing that a viewer may not do
      const viewer = team.people[VIEWER]!.page
      if (isPhone) await viewer.setViewportSize({ width: 390, height: 844 })
      const own = (key: string) => en(`specs.oldSystemFiles.${key}`)
      // a list goes on, files are made of what everybody may read anyway, and a file can be compared with what was published
      const may: Partial<Record<OldSystemStepName, string[]>> = { sort: [en('specs.codeSort.list.more')], publish: [own('form.save'), own('verify.choose')] }
      for (const { step } of (await system()).steps) {
        await openShown(viewer, team, `${url}?step=${step}`, work(viewer, step))
        const there = async () => (await pressable(work(viewer, step))).join(' | ')
        const says = (may[step] ?? []).join(' | ')
        await expect.poll(there, { message: `what a viewer can press at ${step}`, timeout: 30_000 }).toBe(says)
        // nor when all parts of the step have come
        await expect(viewer.locator('main [aria-busy="true"]')).toHaveCount(0)
        expect(await steady(there, 1_000, { what: `what a viewer can press at ${step}` })).toBe(says)
        await fits(viewer, `${step} for a viewer`)
      }
      await viewer.locator('[data-page-bar-menu]').click()
      const entries = viewer.getByRole('menuitem').or(viewer.getByRole('menuitemcheckbox'))
      await expect(entries.and(viewer.locator('[data-agent-drawer-toggle]'))).toHaveCount(1)
      await expect(entries.and(viewer.locator('[data-old-publish]'))).toHaveCount(isPhone ? 1 : 0)
      await expect(entries).toHaveCount(isPhone ? 2 : 1)
    })
  }
})
