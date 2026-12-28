/**
 * RUL-6 in the web app on the local stack (a fresh organisation per test, SPC-16's `specsTeam`; the account's copy of
 * `billing-demo` on the fake GitHub): a second look at the code of a feature, from its Rules tab.
 *
 * - By keyboard from the tab to the page. Without a repository, and then without an AI connection, the start is refused in
 *   words, and nothing started. A Viewer reads the page and has no button. The switch off; an address without a feature.
 * - What a look found, from an answer written by the test, because the agent runs in the platform's own tests
 *   (`second-look.integration.ts`): what differs first with the lines of code, what both say closed. A confirmed rule
 *   offers the question only. Taking one rule over, asking which is right, and taking all over, with the focus kept at
 *   the rule; a result that is no longer the newest; axe; 320 px.
 */
import { randomUUID } from 'node:crypto'
import type { Page } from '@playwright/test'
import type { SecondLook, SecondLookPair, TakeSecondLookBody } from '@nexgile/platform-client'
import { setFlag } from '../support/admin.ts'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { en } from '../support/session-checks.ts'
import { seedDocument, storedMarkdown } from './support/spec-editor.ts'
import { addProjectMember, clientOf, createProject, expect, openShown, specsPaths, test, type SpecsTeam } from './support/specs-fixtures.ts'
import { openPanel } from './support/side-panel.ts'

const EDITOR = 'editor@acme.test'
const VIEWER = 'viewer@acme.test'
const KEY = 'LOOK'
const TEXT = ['# Refunds', '', '## Requirements', '', '- REQ-REF-001: Refunds over 500 euros need a second person.', '- REQ-REF-002: A refund needs a reason.', ''].join('\n')
const w = (key: string, values?: Record<string, string | number>) => en(`specs.secondLook.${key}`, values)

const featurePath = (team: SpecsTeam) => `${specsPaths.project(team.orgSlug, KEY)}/features/refunds`
const look = (page: Page, state: string) => page.locator(`[data-look="${state}"]`)
const rule = (page: Page, n: number) => page.locator(`[data-look-rule="${n}"]`)
const sideways = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)

async function refunds(team: SpecsTeam): Promise<{ projectId: string; documentId: string }> {
  const project = await createProject(team, { name: 'Second look', key: KEY, visibility: 'private' })
  await addProjectMember(team, project.id, EDITOR, 'editor')
  const doc = await clientOf(team).call('specs.projectDocs.create', { params: { orgId: team.orgId, projectId: project.id }, body: { kind: 'feature', name: 'refunds', title: 'Refunds' } })
  await seedDocument(team, doc.id, TEXT)
  return { projectId: project.id, documentId: doc.id }
}

test('RUL-6: from the Rules tab by keyboard, refused starts, a reader without rights, no such feature, the switch off, axe', async ({ browser, specsTeam, fakeGithub }) => {
  test.setTimeout(180_000)
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }, { email: VIEWER, orgRole: 'viewer' }])
  const { projectId, documentId } = await refunds(team)
  await addProjectMember(team, projectId, VIEWER, 'viewer')
  const { page: editor, consoleGuard } = team.people[EDITOR]!
  const viewer = team.people[VIEWER]!.page

  const tab = async () => {
    await openShown(editor, team, featurePath(team), editor.locator('[data-editor-ready="true"]'))
    await openPanel(editor, 'feature-rules')
    await expect(editor.locator('[data-rules="2"]')).toBeVisible()
  }
  await tab()
  await editor.locator('[data-second-look]').focus()
  await editor.keyboard.press('Enter')
  await expect(editor).toHaveURL(new RegExp(`${featurePath(team)}/second-look$`))
  await expect(editor.locator('[data-look-none]')).toContainText(w('noneHow'))
  await expectNoSeriousViolations(editor, { include: '[data-look-none]' })
  await openShown(viewer, team, `${featurePath(team)}/second-look`, viewer.locator('[data-look-none]'))
  await expect(viewer.locator('[data-look-none]')).toContainText(w('noneReader'))
  await expect(viewer.locator('[data-look-start]')).toHaveCount(0)

  // nothing to read, then nobody to read it: both are said, and no job was made
  consoleGuard.allow(/409/)
  await editor.locator('[data-look-start]').focus()
  await editor.keyboard.press('Enter')
  await expect(editor.getByText(w('refused.noRepository'))).toBeVisible()
  const { repositories } = await fakeGithub.installApp(team.org, { repositories: ['billing-demo'] })
  await clientOf(team).call('specs.repositories.connect', { params: { orgId: team.orgId, projectId }, body: { gitRepositoryId: repositories[0]!.id } })
  await editor.locator('[data-look-start]').click()
  await expect(editor.getByText(en('specs.agent.errors.agentNotReady'))).toBeVisible()
  await expect(editor.getByText(w('refused.noRepository'))).toHaveCount(0)
  await expect(editor.locator('[data-look-none]')).toBeVisible()
  expect(await storedMarkdown(team, documentId)).toBe(TEXT)

  await editor.goto(`${specsPaths.project(team.orgSlug, KEY)}/features/nothing/second-look`)
  await expect(editor.getByRole('heading', { name: en('web.shell.notFound.title') })).toBeVisible()

  await setFlag('specs.second_look', '--deny-org', team.orgSlug)
  try {
    await openShown(editor, team, `${featurePath(team)}/second-look`, editor.locator('[data-look-off]'))
    await expect(editor.locator('[data-look-start]')).toHaveCount(0)
    await tab()
    await expect(editor.locator('[data-second-look]')).toHaveCount(0)
  } finally {
    await setFlag('specs.second_look', '--remove-deny-org', team.orgSlug)
  }
})

test('RUL-6: what a second look found, one rule taken over, one asked about, all others together, a result that is no longer the newest, axe, 320 px', async ({ browser, specsTeam }) => {
  test.setTimeout(120_000)
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }])
  await refunds(team)
  const { page: editor, consoleGuard } = team.people[EDITOR]!
  const second = (text: string, line: number) => ({ section: 'requirements' as const, text, code: [{ path: 'src/refunds/refund.ts', lineFrom: line, lineTo: line + 2, url: `https://github.example/acme/shop/blob/c/src/refunds/refund.ts#L${line}-L${line + 2}` }], concluded: null })
  const first = (ref: string, text: string, confirmed = false) => ({ ruleId: randomUUID(), ref, text, confirmed, now: 'same' as const })
  const pair = (over: Partial<SecondLookPair>): SecondLookPair => ({ n: 0, first: null, second: null, by: null, difference: null, elsewhere: false, suggestion: null, point: null, may: [], ...over })
  let now: SecondLook = {
    state: 'done', jobId: randomUUID(), startedAt: '2026-12-20T10:00:00.000Z', startedBy: 'Eddie Editor', errorCode: null, costUsd: 0.42, approved: false, enabled: true, mayStart: true, mayStop: false,
    result: {
      jobId: randomUUID(), at: '2026-12-20T10:05:00.000Z', repository: 'acme/shop', commit: 'c'.repeat(40), otherRepositories: ['acme/mail'], left: 0,
      pairs: [
        pair({ n: 0, first: first('REQ-REF-001', 'Refunds over 500 euros need a second person.', true), second: second('Refunds over 300 euros need a second person.', 3), by: 'code', difference: 'number', may: ['point'] }),
        pair({ n: 1, first: first('REQ-REF-002', 'A refund needs a reason.'), second: second('Every refund needs a reason.', 9), by: 'words' }),
        ...['A refund has a number.', 'A refund goes back to the card that paid.', 'Gift cards are never refunded.'].map((text, i) => pair({ n: 2 + i, second: second(text, 20 + i * 5), may: ['suggestion'] })),
      ],
    },
  }
  const asked: TakeSecondLookBody[] = []
  await editor.route('**/second-look', (route) => (route.request().resourceType() === 'document' ? route.fallback() : route.fulfill({ json: now })))
  await editor.route('**/second-look/take', async (route) => {
    const body = route.request().postDataJSON() as TakeSecondLookBody
    asked.push(body)
    if (asked.length === 4) return route.fulfill({ status: 409, json: { error: { code: 'conflict', message: 'x', details: { reason: 'looked_again' }, requestId: 'r' } } })
    const pairs = now.result!.pairs.map((p) => (!body.rules.includes(p.n) ? p : body.as === 'point' ? { ...p, may: [], point: { number: 7, state: 'open' as const } } : { ...p, may: [], suggestion: { id: randomUUID(), status: 'pending' as const } }))
    now = { ...now, result: { ...now.result!, pairs } }
    await route.fulfill({ json: { taken: body.rules.length, left: 0, look: now } })
  })
  await openShown(editor, team, `${featurePath(team)}/second-look`, look(editor, 'done'))
  await expect(editor.locator('[data-look-found="2/2"]')).toHaveText(w('found.again_other', { found: '2', number: '2' }))
  await expect(editor.locator('[data-look-others]')).toContainText('acme/mail')
  await expect(rule(editor, 0)).toContainText(w('row.confirmed'))
  await expect(rule(editor, 0).locator('[data-look-take]')).toHaveCount(0)
  await expect(rule(editor, 0).locator('[data-look-lines] a')).toHaveAttribute('href', /refund\.ts#L3-L5$/)
  await expect(rule(editor, 1)).toBeHidden()
  await editor.locator('[data-look-group="same"] summary').focus()
  await editor.keyboard.press('Enter')
  await expect(rule(editor, 1)).toHaveText(/A refund needs a reason\./)
  await expectNoSeriousViolations(editor, { include: '[data-look]' })
  await editor.setViewportSize({ width: 320, height: 700 })
  await expect.poll(() => sideways(editor)).toBeLessThanOrEqual(0)
  await editor.setViewportSize({ width: 1280, height: 800 })

  // the button goes with the answer, and the focus stays at the rule
  await rule(editor, 0).locator('[data-look-ask]').focus()
  await editor.keyboard.press('Enter')
  await expect(editor.locator('[data-look-said]')).toHaveText(w('ask.done'))
  await expect(rule(editor, 0)).toBeFocused()
  await expect(rule(editor, 0).getByRole('link', { name: 'OP-7' })).toHaveAttribute('href', new RegExp(`/${KEY}/open-points/OP-7$`))
  await rule(editor, 3).locator('[data-look-take]').click()
  await expect(rule(editor, 3).locator('[data-look-suggestion="pending"]')).toBeVisible()
  await expect(editor.locator('[data-look-said]')).toHaveText(w('take.done_one', { number: '1' }))
  // what waits already is not among "all"
  await expect(editor.locator('[data-look-take-all="2"]')).toHaveText(w('take.all_other', { number: '2' }))
  await editor.locator('[data-look-take-all]').click()
  await expect(editor.locator('[data-look-take-all]')).toHaveCount(0)
  expect(asked.map((b) => [b.as, b.rules])).toEqual([['point', [0]], ['suggestion', [3]], ['suggestion', [2, 4]]])

  // somebody else had the code read again: the page says so and shows that one
  now = { ...now, result: { ...now.result!, pairs: now.result!.pairs.map((p) => (p.n === 2 ? { ...p, suggestion: null, may: ['suggestion'] } : p)) } }
  await editor.reload()
  consoleGuard.allow(/409/)
  await expect(rule(editor, 2).locator('[data-look-take]')).toBeVisible()
  now = { ...now, startedBy: 'Mia Member', result: { ...now.result!, jobId: randomUUID() } }
  await rule(editor, 2).locator('[data-look-take]').click()
  await expect(editor.getByText(w('refused.lookedAgain'))).toBeVisible()
  await expect(look(editor, 'done')).toContainText('Mia Member')

  // at work: the result of the one before stays, and only stopping is offered
  now = { ...now, state: 'reading', mayStart: false, mayStop: true, costUsd: 0 }
  await editor.reload()
  await expect(look(editor, 'reading')).toContainText(w('run.before'))
  await expect(editor.locator('[data-look-stop]')).toBeVisible()
  await expect(editor.locator('[data-look-start]')).toHaveCount(0)
  // the answer that ends it comes by itself
  now = { ...now, state: 'failed', errorCode: 'turn_failed', mayStart: true, mayStop: false }
  await expect(look(editor, 'failed')).toContainText(w('run.failed'), { timeout: 15_000 })
})
