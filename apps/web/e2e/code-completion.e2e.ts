/**
 * SHW-7 (#2345): suggestions while somebody types in the code editor, in real workspace containers (docs/cloud/code-completion.md).
 *
 * - The normal way: a function from its name, one word, the rest, undone in one step, dropped, off for one language; in every language that the editor knows.
 *   The file changes only when somebody takes it, and what it costs stands beside the editor and on the page of the own use.
 * - A hidden file that is open goes nowhere. The model slow, away, refused or silent: typing goes on, and one sign says why.
 * - Who may do what: the owner sets it, an editor uses it, a viewer gets nothing, also not by hand.
 * - With the switch off nothing of it is there.
 */
import type { FakeTurn } from '../../electron/e2e/support/fake-llm-server.ts'
import { setFlag } from './support/admin.ts'
import { expectNoSeriousViolations } from './support/axe.ts'
import { budgetsOn } from './support/budgets.ts'
import { expect, test, type TestOrg } from './support/fixtures.ts'
import { NEEDS_RUNNER_CONTAINERS, runnerContainers } from './support/runners.ts'
import { en } from './support/session-checks.ts'
import { loadUntilShown } from './support/load.ts'
import { openAs } from './support/ticket-desk.ts'
import { CODE_COMPLETION, editor, ghost, greyText, head, keys, newLineAfter, PLACES, pathOf, s, savedText, showsGrey, TYPED_SHOP, typist, type Language } from './support/typing.ts'
import { openFile, shot } from './support/vs-code.ts'
import { asOwner, createReadyWorkspace, deleteWorkspaces, runnerCall, shareModels, trustRepositories } from './support/workspace.ts'

const settings = (org: TestOrg, workspaceId: string) => `/o/${org.slug}/agents/w/${workspaceId}?route=${encodeURIComponent('settings/ai')}`
/** What a million tokens cost: the use is counted with them. */
const PRICE = { inputPrice: 5, outputPrice: 50 }

test.use({ actionTimeout: 30_000 })

test.describe('suggestions while typing (SHW-7)', () => {
  test.skip(!runnerContainers(), NEEDS_RUNNER_CONTAINERS)
  test.beforeEach(async ({ org, page }) => {
    test.setTimeout(420_000)
    await setFlag(CODE_COMPLETION, '--allow-org', org.slug)
    await page.setViewportSize({ width: 1440, height: 900 })
  })
  test.afterEach(({ org }) => deleteWorkspaces(org))

  test('the normal way: one word, the rest, one step of Undo, dropped, off for a language, and what it costs', async ({ page, org, fakeGithub, scriptedModel, consoleGuard }) => {
    const { asked, respond } = typist()
    const model = await scriptedModel(respond, { reply: 'Ready.' })
    // The organisation's model, with its price, and an organisation that counts what each person uses
    await budgetsOn(org)
    await shareModels(org, model, { [model.model]: PRICE }, model.model)
    const installed = await fakeGithub.installApp(org, { repositories: ['hello-world'] })
    await fakeGithub.pushCommit(installed.repositories[0]!.fullName, TYPED_SHOP, 'A made-up shop')
    const workspace = await asOwner(org, async (client) => {
      const { workspace: made } = await client.call('workspaces.create', { params: { orgId: org.id }, body: { name: 'hello-world', repositoryIds: [installed.repositories[0]!.id] } })
      await expect.poll(async () => (await client.call('workspaces.get', { params: { orgId: org.id, workspaceId: made.id } })).workspace.state, { timeout: 120_000 }).toBe('running')
      return made
    })
    await loadUntilShown(page, () => page.goto(`/o/${org.slug}/agents/w/${workspace.id}`), page.locator('[data-workspace-app]'), { guard: consoleGuard, timeout: 120_000 })
    await trustRepositories(page)
    await loadUntilShown(page, () => page.reload(), page.getByTestId('project-name-menu'), { guard: consoleGuard, timeout: 60_000 })
    const { file, line, typed, says } = PLACES.typescript
    await openFile(page, 'money.ts', 1)
    await openFile(page, 'total.ts', line)
    await expect(head(page)).toContainText(s('title'))
    await expect(head(page)).toContainText(/fast model \(.+\) · 0 US dollars today/)
    await expect(keys(page)).toContainText(s('neverSent'))
    await newLineAfter(page, line)
    await page.keyboard.type(typed)
    await showsGrey(page, says)
    await shot(page, '1-grey')
    await expectNoSeriousViolations(page)

    // Saved now, the file has what was typed and nothing of the suggestion
    const written = (...lines: string[]) => TYPED_SHOP[file].replace('sumOf(items)\n}', ['sumOf(items)', ...lines, '}'].join('\n'))
    await page.keyboard.press('Control+s')
    await expect.poll(() => savedText(page)).toMatch(/const rest =\s*\n}/)

    // Typed again, the same is there without another question. The next word, then the rest with the other key, and everything of it back in two steps
    const questions = asked.length
    await page.keyboard.press('Backspace')
    await page.keyboard.type(' ')
    await showsGrey(page, says)
    expect(asked.slice(questions).filter(one => one.includes(`${typed}<cursor/>`))).toEqual([])
    await page.keyboard.press('Control+ArrowRight')
    await showsGrey(page, says.slice('sum'.length))
    await page.keyboard.press('Tab')
    await expect(ghost(page)).toHaveCount(0)
    await page.keyboard.press('Control+s')
    await expect.poll(() => savedText(page)).toBe(written(...`  ${typed}${says}`.split('\n')))
    await page.keyboard.press('Control+z')
    await expect(editor(page).locator('.view-lines')).not.toContainText('Math.max')
    await expect(editor(page).locator('.view-lines')).toContainText(/const\s+rest\s+=\s+sum/)
    await page.keyboard.press('Control+y')
    await expect(editor(page).locator('.view-lines')).toContainText('Math.max')

    // What was sent: the file, and the open one beside it
    const sent = asked[0]!
    expect(sent).toContain('<open_file name="src/money.ts">')
    expect(sent).toContain('export function sumOf(items: Item[]): number {')
    expect(sent).toContain(`${typed}<cursor/>`)

    // The cost beside the editor, and on the page of the own use
    await expect(head(page)).toContainText(/0\.00\d+ US dollars today/)

    // Dropped with Escape: it does not come back with the next letters of the same
    await newLineAfter(page, 1)
    await page.keyboard.type(PLACES.typescript.typed)
    await showsGrey(page, says)
    await page.keyboard.press('Escape')
    await expect(ghost(page)).toHaveCount(0)
    // Once the language server has read the project, the names in sight go along: nobody waits for them, so not with every question
    for (let time = 0; time < 20 && !/<names>[^<]*sumOf/.test(asked.at(-1)!); time++) {
      const before = asked.length
      await page.keyboard.type('s')
      await expect.poll(() => asked.length).toBeGreaterThan(before)
    }
    expect(asked.at(-1)).toMatch(/<names>[^<]*sumOf/)
    await page.keyboard.press('Control+z')

    // Off for this language only
    await head(page).getByRole('button', { name: s('options') }).click()
    await page.getByRole('menuitemcheckbox', { name: s('inLanguage', { language: 'TypeScript' }) }).click()
    await expect(head(page)).toContainText(s('offFor', { language: 'TypeScript' }))
    await expect(keys(page)).toHaveCount(0)
    const before = asked.length
    await newLineAfter(page, 1)
    await page.keyboard.type(PLACES.typescript.typed)
    await page.keyboard.press('Control+s')
    await openFile(page, 'vouchers.md', PLACES.markdown.line)
    await newLineAfter(page, PLACES.markdown.line)
    await page.keyboard.type(PLACES.markdown.typed)
    await showsGrey(page, PLACES.markdown.says)
    expect(asked.slice(before).filter(one => one.includes('name="src/total.ts" language'))).toEqual([])
    // With the button too, and the cursor stays in the text
    await keys(page).getByRole('button', { name: s('take') }).click()
    await page.keyboard.type(' Always.')
    await page.keyboard.press('Control+s')
    await expect.poll(() => savedText(page)).toContain(`${PLACES.markdown.typed}${PLACES.markdown.says} Always.`)

    // After a reload the choice holds, and the use counts for this person
    await page.reload()
    await expect(head(page)).toBeVisible({ timeout: 60_000 })
    await expect(head(page)).toContainText(/0\.0\d+ US dollars today/)
    await expect.poll(async () => (await asOwner(org, client => client.call('budgets.use', { params: { orgId: org.id }, query: { period: 'day' } }))), { timeout: 90_000, intervals: [2_000] })
      .toMatchObject({ works: expect.arrayContaining([expect.objectContaining({ work: 'typing', usedUsd: expect.any(Number) })]) })
    await page.goto(`/account/usage?space=${org.slug}`)
    await expect(page.locator('[data-use-line="typing"]')).toContainText(en('web.budgets.work.typing'), { timeout: 30_000 })
  })

  test('in each language of the editor, within 700 ms of the last key', async ({ page, org, fakeGithub, scriptedModel, consoleGuard }) => {
    const { respond } = typist()
    const model = await scriptedModel(respond, { reply: 'Ready.' })
    await createReadyWorkspace(page, org, { fakeGithub, model, guard: consoleGuard }, { files: TYPED_SHOP })
    const times: number[] = []
    for (const language of Object.keys(PLACES) as Language[]) {
      const { file, line, typed, says } = PLACES[language]
      await openFile(page, file.slice(file.lastIndexOf('/') + 1), line)
      await newLineAfter(page, line)
      await page.keyboard.type(typed)
      await showsGrey(page, says)
      await page.keyboard.press('Tab')
      await page.keyboard.press('Control+s')
      await expect.poll(() => savedText(page), { message: language }).toContain(`${typed}${says}`)
      // Twice more, timed from the last key to the first grey letter on the screen
      for (let time = 0; time < 4; time++) {
        await page.keyboard.press('Control+End')
        await page.keyboard.press('Enter')
        await page.keyboard.type(typed.slice(0, -1))
        await page.evaluate(() => {
          const w = window as unknown as { typedAt: number; greyAt: number }
          w.greyAt = 0
          addEventListener('keydown', () => { w.typedAt = performance.now() }, { capture: true, once: true })
          const look = () => (document.querySelector('.ghost-text-decoration, .ghost-text') ? void (w.greyAt = performance.now()) : requestAnimationFrame(look))
          requestAnimationFrame(look)
        })
        await expect(ghost(page)).toHaveCount(0)
        await page.keyboard.type(typed.slice(-1))
        await expect.poll(() => page.evaluate(() => (window as unknown as { greyAt: number }).greyAt), { timeout: 20_000 }).toBeGreaterThan(0)
        times.push(await page.evaluate(() => { const w = window as unknown as { typedAt: number; greyAt: number }; return Math.round(w.greyAt - w.typedAt) }))
        await page.keyboard.press('Escape')
      }
    }
    times.sort((a, b) => a - b)
    test.info().annotations.push({ type: 'ms from the last key to the grey text', description: times.join(' ') })
    expect(times[Math.ceil(times.length * 0.95) - 1]).toBeLessThan(700)
  })

  test('a hidden file goes nowhere; the model slow, away, refused or silent: typing goes on and one sign says it', async ({ page, org, fakeGithub, scriptedModel, consoleGuard }) => {
    let state: FakeTurn | undefined
    const { asked, respond } = typist({ answer: () => state })
    const model = await scriptedModel(respond, { reply: 'Ready.' })
    await createReadyWorkspace(page, org, { fakeGithub, model, guard: consoleGuard }, { files: TYPED_SHOP })
    await openFile(page, 'plan.ts', 1)
    await newLineAfter(page, 1)
    await page.keyboard.type(PLACES.typescript.typed)
    await expect(head(page)).toContainText(s('hidden'))
    await expect(keys(page)).toHaveCount(0)
    expect(asked).toEqual([])
    await page.keyboard.press('Control+s')
    const { file, line, typed, says } = PLACES.typescript
    await openFile(page, 'total.ts', line)
    await newLineAfter(page, line)
    await page.keyboard.type(typed)
    await showsGrey(page, says)
    expect(asked.join('\n')).not.toContain('nobody may know this')
    await page.keyboard.press('Escape')

    const typesOn = async (words: string) => {
      await page.keyboard.press('Control+End')
      await page.keyboard.press('Enter')
      await page.keyboard.type(words)
      await expect(editor(page).locator('.view-line', { hasText: words })).toBeVisible()
    }
    // A model that needs five seconds is waited for; one that needs ten is not: typing goes on, and the sign says that it needs too long
    state = { content: `<insert>${says}</insert>`, delayMs: 5_000 }
    await typesOn('slowly = ')
    await showsGrey(page, says)
    await page.keyboard.press('Escape')
    state = { content: `<insert>${says}</insert>`, delayMs: 10_000 }
    await typesOn('one = ')
    await expect(head(page).getByRole('status')).toHaveText(s('slow'), { timeout: 20_000 })
    await shot(page, '2-slow')
    await expectNoSeriousViolations(page)
    // Nothing, words without the tag that repeat the line, half an answer
    state = { content: '<insert></insert>' }
    await typesOn('two = ')
    await expect(head(page).locator('[data-suggestions="cost"]')).toBeVisible({ timeout: 20_000 })
    expect(await greyText(page)).toBe('')
    state = { content: 'three = sumOf(items)' }
    await typesOn('three = ')
    await showsGrey(page, 'sumOf(items)')
    await page.keyboard.press('Escape')
    // Refused, three times: the sign, and then the model is left alone for a while
    state = { error: { status: 429, message: 'Too many requests' } }
    for (const word of ['four = ', 'five = ', 'six = ']) await typesOn(word)
    await expect(head(page).getByRole('status')).toHaveText(new RegExp(`${s('failed')}|${s('slow')}`), { timeout: 40_000 })
    // All that was typed is there
    await page.keyboard.press('Control+s')
    await expect.poll(() => savedText(page)).toMatch(/one = \n+two = \n+three = \n+four = \n+five = \n+six = /)
  })

  test('the owner sets it for everybody, an editor uses it, and who may only look gets nothing, also not by hand', async ({ page, org, fakeGithub, scriptedModel, addMember, browser, consoleGuard }) => {
    const { asked, respond } = typist()
    const model = await scriptedModel(respond, { reply: 'Ready.' })
    const { workspace, route } = await createReadyWorkspace(page, org, { fakeGithub, model, guard: consoleGuard }, { files: TYPED_SHOP })
    const target = { orgId: org.id, workspaceId: workspace.id }
    const part = (of = page) => of.locator('section').filter({ hasText: en('settings.ai.suggest.description') }).last()
    await page.goto(settings(org, workspace.id))
    await expect(part()).toBeVisible({ timeout: 60_000 })
    await part().scrollIntoViewIfNeeded()
    await expectNoSeriousViolations(page)
    await shot(page, '3-settings')

    // A model of its own, the limit of a day, comments
    await part().getByRole('button', { name: new RegExp(en('settings.ai.suggest.fast')) }).click()
    // "scripted-1a2b" reads "Scripted 1a2b"
    const name = new RegExp(model.model.replace('-', '.'), 'i')
    await page.locator('button[aria-pressed]', { hasText: name }).last().click()
    await expect(part().getByRole('button', { name })).toBeVisible()
    const day = part().getByRole('textbox', { name: en('settings.ai.suggest.day') })
    await day.fill('99')
    await expect(part()).toContainText(en('settings.ai.suggest.dayWrong', { most: '50' }))
    await day.fill('2,50')
    await day.press('Enter')
    await part().getByRole('switch', { name: en('settings.ai.suggest.comments') }).click()
    const saved = () => runnerCall(page, target, 'settings:getCodeCompletion')
    await expect.poll(saved).toMatchObject({ kind: 'result', result: { isOn: true, dayUsd: 2.5, inComments: false, chosen: { model: model.model } } })

    const address = `/o/${org.slug}/agents/w/${workspace.id}?route=${encodeURIComponent(route)}`
    const joins = async (email: string, role: 'editor' | 'viewer') => {
      const userId = await addMember(org, email, 'editor')
      await asOwner(org, client => client.call('workspaces.access.set', { params: { orgId: org.id, workspaceId: workspace.id, userId }, body: { role } }))
      return openAs(() => browser.newContext(), email, address)
    }
    // An editor gets suggestions, none in a comment, and reads the settings without changing them
    const eddie = await joins('editor@acme.test', 'editor')
    const { line, typed, says } = PLACES.typescript
    await openFile(eddie.page, 'total.ts', line)
    await newLineAfter(eddie.page, line)
    await eddie.page.keyboard.type(`// ${typed}`)
    await expect(editor(eddie.page).locator('.view-lines')).toContainText('const rest')
    await eddie.page.keyboard.press('Enter')
    await eddie.page.keyboard.press('Control+/')
    await eddie.page.keyboard.press('Home')
    await eddie.page.keyboard.press('Shift+End')
    await eddie.page.keyboard.type(typed)
    await showsGrey(eddie.page, says)
    expect(asked.filter(one => one.includes(`// ${typed}<cursor/>`))).toEqual([])
    const path = await pathOf(eddie.page)
    await eddie.page.goto(settings(org, workspace.id))
    await expect(part(eddie.page)).toContainText(en('settings.ai.suggest.ownerSets'), { timeout: 60_000 })
    await expect(part(eddie.page).getByRole('switch', { name: en('settings.ai.suggest.on') })).toBeDisabled()
    expect(await runnerCall(eddie.page, target, 'settings:setCodeCompletion', [{ isOn: false }])).toMatchObject({ kind: 'error', code: 'FORBIDDEN_ROLE' })

    // Who may only look
    const victor = await joins('viewer@acme.test', 'viewer')
    await victor.page.goto(settings(org, workspace.id))
    await expect(part(victor.page)).toContainText(en('settings.ai.suggest.mayNot'), { timeout: 60_000 })
    const before = asked.length
    const question = { path, languageId: 'typescript', before: 'a', after: '', line: 1, column: 2, open: [] }
    for (const [channel, args] of [['workbench:completeCode', [question]], ['settings:setCodeCompletion', [{ isOn: false }]]] as const) {
      expect([channel, await runnerCall(victor.page, target, channel, [...args])]).toMatchObject([channel, { kind: 'error', code: 'FORBIDDEN_ROLE' }])
    }
    // By hand: outside of the workspace, a wrong body
    expect(await runnerCall(page, target, 'workbench:completeCode', [{ ...question, path: '/etc/passwd' }])).toMatchObject({ kind: 'error' })
    expect(await runnerCall(page, target, 'workbench:completeCode', [{ ...question, open: ['/data/runner/config.json'] }])).toMatchObject({ kind: 'error' })
    expect(await runnerCall(page, target, 'workbench:completeCode', [{ ...question, path: '/tmp/total.ts', before: 7 }])).toMatchObject({ kind: 'error', message: expect.stringContaining('before') })
    expect(asked).toHaveLength(before)

    // The owner turns it off: for the editor too
    await part().getByRole('switch', { name: en('settings.ai.suggest.on') }).click()
    await expect.poll(saved).toMatchObject({ result: { isOn: false, trouble: 'off' } })
    await eddie.page.goto(address)
    await openFile(eddie.page, 'money.ts', 1)
    await expect(head(eddie.page)).toHaveCount(0)

    const stranger = await openAs(() => browser.newContext(), 'owner@globex.test', '/')
    expect(await runnerCall(stranger.page, target, 'workbench:completeCode', [question])).not.toMatchObject({ kind: 'result' })
  })

  test('with the switch off nothing of it is there, and the channels refuse', async ({ page, org, fakeGithub, scriptedModel, consoleGuard }) => {
    await setFlag(CODE_COMPLETION, '--remove-allow-org', org.slug)
    const { asked, respond } = typist()
    const model = await scriptedModel(respond, { reply: 'Ready.' })
    const { workspace } = await createReadyWorkspace(page, org, { fakeGithub, model, guard: consoleGuard }, { files: TYPED_SHOP })
    const { file, line, typed, says } = PLACES.typescript
    await openFile(page, 'total.ts', line)
    await newLineAfter(page, line)
    await page.keyboard.type(`${typed}1`)
    await page.keyboard.press('Control+s')
    await expect.poll(() => savedText(page)).toContain(`${typed}1`)
    await expect(head(page)).toHaveCount(0)
    await expect(keys(page)).toHaveCount(0)
    await expect(page.getByText(says.split('\n')[0]!)).toHaveCount(0)
    const target = { orgId: org.id, workspaceId: workspace.id }
    for (const [channel, args] of [['workbench:completeCode', [{}]], ['settings:getCodeCompletion', []], ['settings:setCodeCompletion', [{ isOn: true }]]] as const) {
      expect([channel, await runnerCall(page, target, channel, [...args])]).toMatchObject([channel, { kind: 'error', code: 'FEATURE_DISABLED' }])
    }
    await page.goto(settings(org, workspace.id))
    await expect(page.getByText(en('settings.ai.advanced'), { exact: true })).toBeVisible({ timeout: 60_000 })
    await expect(page.getByText(s('title'), { exact: true })).toHaveCount(0)
    expect(asked).toEqual([])
  })
})
