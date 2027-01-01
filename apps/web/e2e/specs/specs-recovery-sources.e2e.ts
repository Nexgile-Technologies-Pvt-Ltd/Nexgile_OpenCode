/**
 * SOU-1 (#2251): a long recovery run that reads what people wrote beside the code, in the browser on the local stack, with a scripted agent
 * that uses the real tools (needs runner containers).
 *
 * - With `specs.full_depth` on for the organisation: the run says what it will read, and makes the tree that a person approves; the agent reads the
 *   handbook, names a criterion with its lines of code and its sentence, and notes a promise that no code does. The page shows "What I read" and "Only on paper", also to who comes
 *   later; a promise opens the handbook at its words; a file that the person may not open is a number, and who may open it is told why the
 *   run did not read it. By keyboard, at 320 px, with axe.
 * - With it off: no card, and the agent gets no tool for what people wrote.
 *
 * What an answer gets, how a source counts and what is refused is tested on PostgreSQL (`recovery/__tests__/run-sources.integration.ts`).
 */
import { randomUUID } from 'node:crypto'
import type { Page } from '@playwright/test'
import { PRODUCT_PART_LANGUAGE, PRODUCT_TREE_DIFFERS_LANGUAGE, PRODUCT_TREE_LANGUAGE } from '@nexgile/spec-model/product-reading'
import { offeredToolName } from '../../../electron/e2e/support/fake-llm-server.ts'
import { setFlag } from '../support/admin.ts'
import { expectNoSeriousViolations } from '../support/axe.ts'
import type { FakeGithubHelpers, StartScriptedModel } from '../support/fixtures.ts'
import { signInPath } from '../support/people.ts'
import { runnerContainers } from '../support/runners.ts'
import { en } from '../support/session-checks.ts'
import { literal, shareConnection, systemSql } from './support/chat-turns.ts'
import { designsTurn } from './support/design-page-agent.ts'
import { uploadFile } from './support/meeting.ts'
import { promptOf, ruleAnswer } from './support/rule-verdicts.ts'
import { missedByThumb } from './support/thumb.ts'
import { addProjectMember, clientOf, createProject, expect, openShown, specsPaths, test, userIdOf, type SpecsTeam } from './support/specs-fixtures.ts'

const OLIVIA = 'owner@acme.test'
const EVA = 'editor@acme.test'
const VIC = 'viewer@acme.test'
const KEY = 'REF'
const HANDBOOK = 'Handbook 2025.md'
const TEXT = `# Refunds\n\nA customer gets the money back within 14 days.\n\n# Gift cards\n\nGift cards never expire, and we send them by post.\n`
const LINE = 'export const REFUND_DAYS = 14'
/** Not the name of the folder: that one is given back to whoever makes the tree. */
const FEATURE = 'Getting the money back'

/** A shop whose code pays refunds, and its handbook, which also promises gift cards. */
async function aShop(team: SpecsTeam, fakeGithub: FakeGithubHelpers) {
  const client = clientOf(team)
  const installed = await fakeGithub.installApp(team.org, { repositories: ['specs-demo'] })
  const repository = installed.repositories[0]!
  const code = Object.fromEntries(Array.from({ length: 24 }, (_, i) => [`src/refunds/part${i + 1}.ts`, `export const part${i + 1} = ${i + 1}\n`]))
  await fakeGithub.pushCommit(repository.fullName, { ...code, 'src/refunds/deadline.ts': `// How long a refund takes.\n${LINE}\n` }, 'The shop')
  const project = await createProject(team, { name: 'The old shop', key: KEY, visibility: 'private' })
  await addProjectMember(team, project.id, EVA, 'editor')
  await addProjectMember(team, project.id, VIC, 'viewer')
  const params = { orgId: team.orgId, projectId: project.id }
  await client.call('specs.repositories.connect', { params, body: { gitRepositoryId: repository.id } })
  const handbook = await uploadFile({ team, params }, HANDBOOK, Buffer.from(TEXT), 'text/markdown')
  return { client, params, handbook, home: `${specsPaths.project(team.orgSlug, KEY)}/recovery` }
}

/** A copy from a connected library that only this person may open there. */
async function onlyFor(team: SpecsTeam, projectId: string, fileId: string, email: string): Promise<void> {
  const [source, list, principal] = [randomUUID(), randomUUID(), randomUUID()]
  const [org, user] = [literal(team.orgId), literal(userIdOf(team, email))]
  await systemSql([
    `insert into knowledge_sources (id, org_id, project_id, kind, name, readers_rule) values ('${source}', ${org}, ${literal(projectId)}, 'library', 'Library', 'people')`,
    `insert into knowledge_reader_lists (id, org_id, source_id, digest, layers) values ('${list}', ${org}, '${source}', sha256('${list}'::bytea), 1)`,
    `insert into knowledge_principals (id, org_id, source_id, kind, external_id, user_id) values ('${principal}', ${org}, '${source}', 'person', ${user}, ${user})`,
    `insert into knowledge_list_readers (org_id, list_id, layer, principal_id) values (${org}, '${list}', 1, '${principal}')`,
    `update knowledge_files set source_id = '${source}', external_id = ${literal(fileId)}, source_state = 'current', access_state = 'mirrored', readers_id = '${list}' where id = ${literal(fileId)}`,
  ])
}

/** What a run asks before it writes: what people do with each part of the code and of the documents, one tree of that, and what differs (WHL-1). */
function reading(text: string): string | null {
  const fenced = (language: string, value: unknown) => `\`\`\`${language}\n${JSON.stringify(value)}\n\`\`\``
  const named = (marks: RegExp) => [...new Set([...text.matchAll(marks)].map((m) => m[1]!))]
  const refunds = { name: FEATURE, does: 'A customer gets the money back', under: null }
  if (text.includes('what do people do with this part of a product?')) return fenced(PRODUCT_PART_LANGUAGE, { features: [{ ...refunds, from: named(/key=\\?"(F\d+)/g), alsoReads: [], says: ['A refund takes 14 days.'] }], shared: [], leftOut: [] })
  if (text.includes('what do these documents say that people do')) {
    const pieces = named(/key=\\?"(D\d+)/g)
    return fenced(PRODUCT_PART_LANGUAGE, { pieces: pieces.map((piece) => ({ piece, is: 'one' })), features: [{ ...refunds, from: pieces, says: ['The money comes back within 14 days.'] }], shared: [], leftOut: [] })
  }
  if (text.includes('one tree of all features of a product')) return fenced(PRODUCT_TREE_LANGUAGE, { features: [{ ...refunds, code: 'REF', from: named(/- ([a-z]+\d+) \[/g) }], shared: [], leftOut: [] })
  return text.includes(PRODUCT_TREE_DIFFERS_LANGUAGE) ? fenced(PRODUCT_TREE_DIFFERS_LANGUAGE, { compared: [] }) : null
}

/** The agent: it reads the product and makes its tree when it is asked for that, reads the rules and the handbook, writes one feature, and notes what is only on paper. */
async function anAgent(scriptedModel: StartScriptedModel, asked: { offered: boolean[]; answers: string[] }) {
  return scriptedModel((body) => {
    const messages = (body?.messages ?? []) as Array<{ role?: string; tool_calls?: unknown[]; content?: unknown }>
    const text = JSON.stringify(messages)
    if (text.includes('This answer looks for features to put together')) return { content: 'None.\n\n```json\n{ "merges": [] }\n```' }
    if (text.includes('reads what no area read') || text.includes('compares what people wrote with what the run wrote')) return { content: 'Nothing more was found.' }
    // OLD-3: each rule is read beside its code before the run is over
    const rules = ruleAnswer(promptOf(body), () => ({ verdict: 'agrees' }), (words) => words)
    if (rules) return rules
    const product = reading(text)
    if (product !== null) return { content: product }
    const design = designsTurn(body ?? {}, KEY)
    if (design) return design
    if (!text.includes('This answer works on one area of a long run') && !text.includes('This answer writes one branch of the tree of a long run')) return undefined
    const tool = (name: string) => offeredToolName(body, new RegExp(`${name}$`))
    const step = messages.filter((m) => m.role === 'assistant' && (m.tool_calls?.length ?? 0) > 0).length
    const [skill, propose, read, note] = [tool('read_skill'), tool('propose_document'), tool('read_knowledge_file'), tool('note_only_on_paper')]
    if (!skill || !propose) return { content: 'The tools were not offered.' }
    const file = /- ([0-9a-f-]{36}) \| Handbook 2025\.md/.exec(text)?.[1]
    if (step === 0) {
      asked.offered.push(read !== undefined && note !== undefined && file !== undefined)
      return { toolCalls: [...['requirements-writing-rules', 'design-writing-rules'].map((name) => ({ name: skill, arguments: { project: KEY, skill: name } })), ...(read && file ? [{ name: read, arguments: { fileId: file } }] : [])] }
    }
    if (step === 1) {
      const evidence = [{ rule: 'REQ-REF-001', path: 'src/refunds/deadline.ts', lineFrom: 2, quote: LINE }]
      const sources = file ? [{ anchor: 'REQ-REF-001', fileId: file, section: 'Refunds', quote: 'A customer gets the money back within 14 days.' }] : undefined
      const markdown = '## Overview\n\nA customer sends something back and gets the money.\n\n## Requirements\n\n- REQ-REF-001: A customer gets the money back within 14 days.\n'
      const design = { type: 'system_design', scope: 'service', title: `${FEATURE} design`, summary: 'How the refunds are built', markdown: '## Overview\n\nThe refunds are one module of the shop.\n' }
      // a branch of the tree is written when its feature has both of its pages
      const pages = [{ type: 'feature', title: FEATURE, summary: 'How a customer gets the money back', markdown, evidence, ...(sources ? { sources } : {}) }, ...(text.includes('This answer writes one branch') ? [design] : [])]
      return { toolCalls: pages.map((page) => ({ name: propose, arguments: page })) }
    }
    if (step === 2 && note && file) return { toolCalls: [{ name: note, arguments: { promises: [{ says: 'A gift card is sent by post.', fileId: file, section: 'Gift cards', quote: 'we send them by post' }] } }] }
    asked.answers.push(text.slice(text.lastIndexOf('"role":"tool"'), text.lastIndexOf('"role":"tool"') + 600))
    return { content: 'The feature of this area is proposed.' }
  }, { reply: 'ok' })
}

const run = (page: Page, state: string) => page.locator(`[data-recovery-run-state="${state}"]`)
const card = (page: Page) => page.locator('[data-recovery-sources]')
const paper = (page: Page) => page.locator('[data-recovery-on-paper]')

async function fits(page: Page, what: string): Promise<void> {
  const was = page.viewportSize()!
  await page.setViewportSize({ width: 320, height: 800 })
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth), { message: `${what} fits 320 px` }).toBeLessThanOrEqual(320)
  await page.setViewportSize(was)
}

test.describe('A run that reads what people wrote, with runner containers', () => {
  test.skip(!runnerContainers(), 'needs NEXGILE_DEV_RUNNERS=provider')

  test('SOU-1: what will be read, what was read and why something was not; what is only on paper opens at its words', async ({ browser, specsTeam, fakeGithub, scriptedModel, consoleGuard }) => {
    test.setTimeout(600_000)
    consoleGuard.allow(/ERR_NETWORK_CHANGED/)
    const team = await specsTeam(browser, [{ email: EVA, orgRole: 'editor' }, { email: VIC, orgRole: 'viewer' }])
    await setFlag('specs.full_depth', '--enabled', 'true', '--allow-org', team.orgSlug)
    const asked = { offered: [] as boolean[], answers: [] as string[] }
    const model = await anAgent(scriptedModel, asked)
    const { client, params, handbook, home } = await aShop(team, fakeGithub)
    const wages = await uploadFile({ team, params }, 'Wages.md', Buffer.from('# Wages\n\nA clerk earns something.\n'), 'text/markdown')
    await onlyFor(team, params.projectId, wages, OLIVIA)
    await shareConnection(team, model)
    const [eva, vic] = [EVA, VIC].map((who) => team.people[who]!.page) as [Page, Page]
    const owner = team.owner.page

    // before the start: what will be read
    await client.call('specs.recovery.create', { params, body: { filesPerArea: 30, budgetUsd: 20 } })
    await openShown(eva, team, home, run(eva, 'reading').or(run(eva, 'planned')))
    await expect(card(eva)).toContainText(en('specs.recovery.sources.titlePlanned'))
    await expect(card(eva).locator(`[data-source-file="${handbook}"]`)).toContainText(HANDBOOK)
    await expect(card(eva).locator('[data-sources-closed="0/1"]')).toBeVisible()
    await expect(card(eva)).not.toContainText('Wages')
    await expect(paper(eva)).toHaveCount(0)
    // it reads the product, and a person approves the tree of what it found
    await expect(eva.locator('[data-tree-feature]')).toHaveCount(1, { timeout: 180_000 })
    await eva.locator('[data-tree-approve]').click()

    // the agent has the tools for it, and what it read and noted stands on the page of somebody who only looks
    await openShown(vic, team, home, vic.locator('[data-recovery-run]'))
    await expect(run(vic, 'done')).toBeVisible({ timeout: 400_000 })
    expect(asked.offered).toEqual([true])
    await expect(card(vic).getByRole('heading')).toHaveText(en('specs.recovery.sources.title'))
    await expect(card(vic).locator(`[data-source-file="${handbook}"][data-source-state="read"]`), asked.answers.join('\n')).toBeVisible()
    await expect(card(vic).locator('[data-source-repository]')).toContainText(en('specs.recovery.sources.allRead'))
    await expect(card(vic).locator('[data-sources-add]')).toHaveCount(0)
    await expect(paper(vic)).toContainText('A gift card is sent by post.')
    await expect(paper(vic)).toContainText('we send them by post')
    await expectNoSeriousViolations(vic, { include: 'main' })
    await fits(vic, 'a run with its sources')

    // whoever may open the closed file is told why the run left it
    await openShown(owner, team, home, run(owner, 'done'))
    await card(owner).locator('[data-sources-not-read] summary').click()
    await expect(card(owner).locator(`[data-source-file="${wages}"]`)).toContainText('Eddie')

    // on a phone each file, the reason why one was left and the place of a promise can be hit with a thumb
    const phoneContext = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })
    const phone = await phoneContext.newPage()
    await phone.goto(signInPath(OLIVIA, home))
    await card(phone).locator('[data-sources-not-read] summary').tap()
    for (const width of [390, 320]) {
      await phone.setViewportSize({ width, height: 844 })
      for (const of of ['[data-recovery-sources]', '[data-recovery-on-paper]']) expect(await missedByThumb(phone, of), `a thumb on ${of} at ${width} px`).toEqual([])
    }
    await phoneContext.close()

    // by keyboard to the words of the promise
    await paper(vic).locator('[data-promise-open]').focus()
    await vic.keyboard.press('Enter')
    await expect(vic.locator('[data-passage-state="marked"]')).toBeVisible()
    await expect(vic.locator('[data-passage-mark]').first()).toContainText('we send them by post')
    // and to Knowledge, for who may add to it
    await card(owner).locator('[data-sources-add]').click()
    await expect(owner).toHaveURL(/\/knowledge$/)
  })

  test('SOU-1: with the switch off a run reads the code alone, and its page says nothing of sources', async ({ browser, specsTeam, fakeGithub, scriptedModel, consoleGuard }) => {
    test.setTimeout(600_000)
    consoleGuard.allow(/ERR_NETWORK_CHANGED/)
    const team = await specsTeam(browser, [{ email: EVA, orgRole: 'editor' }, { email: VIC, orgRole: 'viewer' }])
    await setFlag('specs.full_depth', '--deny-org', team.orgSlug)
    const asked = { offered: [] as boolean[], answers: [] as string[] }
    const model = await anAgent(scriptedModel, asked)
    const { client, params, home } = await aShop(team, fakeGithub)
    await shareConnection(team, model)
    const eva = team.people[EVA]!.page
    const plan = await client.call('specs.recovery.create', { params, body: { filesPerArea: 30, budgetUsd: 20 } })
    await openShown(eva, team, home, run(eva, 'planned'))
    await expect(card(eva)).toHaveCount(0)
    await eva.locator('[data-recovery-press="start"]').click()
    await eva.locator('[data-recovery-save]').click()
    await expect(run(eva, 'done')).toBeVisible({ timeout: 400_000 })
    expect(asked.offered).toEqual([false])
    await expect(eva.locator('[data-recovery-sources], [data-recovery-on-paper]')).toHaveCount(0)
    expect((await client.call('specs.recovery.get', { params: { ...params, runId: plan.id } })).documents).toBe(1)
  })
})
