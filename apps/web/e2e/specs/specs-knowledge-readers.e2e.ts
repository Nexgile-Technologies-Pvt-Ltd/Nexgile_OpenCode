/**
 * SRC-6.2 (#908): who reads the copies of a connected source, on the local stack and its made-up Confluence, with the real
 * worker copying:
 *
 * - An Admin connects a space for one person of the project. That person finds the text; a colleague with the same rights
 *   on the project finds nothing, sees no file and is told why, and so does the Admin. The Admin changes the answer to the
 *   colleague and the two change places, then to everyone, which asks for a second yes, and at last to "as in Confluence":
 *   until the permissions are read there, nobody reads the files, and the Admin sees which and why; then who may open the
 *   space there reads them here.
 * - SRC-6.3 (#909): a space is connected "as in Confluence", with a page for a few people and a page below it. Each person
 *   finds from the first moment what they may open there and nothing else. A right that is lost there is lost here at the
 *   next search once the hour is over, and when Confluence does not answer then, the search says that it left files out.
 * - By keyboard alone at 320 px: an answer that is not complete keeps the dialog and takes the focus; nothing is cut off.
 * axe on each step. Every test makes a space of its own on the shared fake, so tests can run beside each other.
 */
import { randomUUID } from 'node:crypto'
import type { Locator, Page } from '@playwright/test'
import { platformScript, setFlag } from '../support/admin.ts'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { en } from '../support/session-checks.ts'
import { stack } from '../support/stack.ts'
import { addProjectMember, clientOf, createProject, expect, openShown, reloadShown, specsPaths, test, type SpecsTeam } from './support/specs-fixtures.ts'

const ADMIN = 'admin@acme.test'
const EDITOR = 'editor@acme.test'
const VIEWER = 'viewer@acme.test'
const words = (key: string, values?: Record<string, string | number>) => en(`specs.knowledge.${key}`, values)

async function order<T>(command: 'space' | 'page' | 'fail', body: Record<string, unknown>): Promise<T> {
  const answer = await fetch(`${stack.fakeDocuments}/_dev/${command}`, { method: 'POST', body: JSON.stringify({ product: 'cloud', ...body }) })
  if (!answer.ok) throw new Error(`the fake refused ${command}: ${answer.status} ${await answer.text()}`)
  return (await answer.json()) as T
}

/** The account that the connection signs in with. It has to see what it copies. */
const READER = 'nexgile-reader@fabrikam.test'

/** A space of this test alone, with one page about something nobody else writes about. */
async function ownSpace(readers?: readonly string[]) {
  const tag = randomUUID().slice(0, 8)
  const name = `Board ${tag}`
  const key = `R${tag.toUpperCase()}`
  await order('space', { space: key, name, ...(readers ? { readers: [READER, ...readers] } : {}) })
  await order('page', { space: key, title: `Merger ${tag}`, body: `<p>The zanzibar${tag} offer is 74 euros.</p>` })
  return { tag, key, name }
}

/** An organisation with the feature, a connection and a project that everybody named is in. */
async function shop(team: SpecsTeam, people: readonly string[]) {
  const client = clientOf(team)
  await client.call('specs.knowledgeConnections.create', { params: { orgId: team.orgId }, body: { kind: 'confluence_cloud', name: 'Wiki', address: 'https://fabrikam.atlassian.net/wiki', credential: { token: 'made-up-confluence-cloud-token' }, places: [] } })
  const project = await createProject(team, { name: 'Shop', key: 'SHP' })
  for (const email of people) await addProjectMember(team, project.id, email, 'viewer')
  await setFlag('specs.knowledge_connected_sources', '--allow-org', team.orgSlug)
  await expect.poll(async () => (await client.call('flags.org', { params: { orgId: team.orgId } })).flags['specs.knowledge_connected_sources'], { timeout: 30_000 }).toBe(true)
  return { project, knowledge: `${specsPaths.project(team.orgSlug, 'SHP')}/knowledge` }
}

const connectButton = (page: Page) => page.locator('[data-knowledge-connect]')
const row = (page: Page) => page.locator('[data-knowledge-connected]')
const answer = (page: Page, rule: 'source' | 'people' | 'everyone') => page.locator(`[data-choice="readers:${rule}"]`)
const dialog = (page: Page) => page.locator('dialog[data-settings-dialog="source-readers"]')

/** Chooses a space and lets it be counted. */
async function count(page: Page, space: { key: string; name: string }): Promise<void> {
  await connectButton(page).click()
  const spaces = page.locator('[data-place-picker="space"]')
  await spaces.getByRole('searchbox').fill(space.key)
  await spaces.getByLabel(space.name).check()
  await page.locator('[data-choose-count]').click()
  await expect(page.locator('[data-choose-step="counted"]')).toBeVisible({ timeout: 60_000 })
}

/** Finds a person by their address and adds them to the list. */
async function add(page: Page, email: string): Promise<void> {
  await page.locator('[data-person-input]').fill(email)
  await page.locator('[data-person-option]').first().click()
  await page.locator('[data-person-add]').click()
}

const THE_FILE = { found: true, files: 1 }
const NOTHING = { found: false, files: 0 }
/** What the page's person finds with a search for the word, and what the list of files has. */
async function seen(page: Page, team: SpecsTeam, word: string): Promise<{ found: boolean; files: number }> {
  await reloadShown(page, team, row(page))
  // the list of files is read beside the sources: it shows either its files or that there is none
  await expect(page.locator('[data-knowledge-file], [data-knowledge-empty]').first()).toBeVisible()
  const files = await page.locator('[data-knowledge-file]').count()
  await page.locator('[data-knowledge-search]').fill(word)
  await page.locator('[data-knowledge-search-submit]').click()
  const hit = page.getByText('offer is 74 euros').first()
  await expect(hit.or(page.locator('[data-knowledge-no-hits]')).first()).toBeVisible()
  return { found: await hit.isVisible(), files }
}

test('two people and one file: who is named finds it, who is not learns nothing of it, and a change holds at once', async ({ browser, specsTeam }) => {
  test.setTimeout(240_000)
  const team = await specsTeam(browser, [{ email: ADMIN, orgRole: 'admin' }, { email: EDITOR, orgRole: 'editor' }, { email: VIEWER, orgRole: 'viewer' }])
  const { knowledge } = await shop(team, [EDITOR, VIEWER])
  const space = await ownSpace([EDITOR])
  const word = `zanzibar${space.tag}`
  const admin = team.people[ADMIN]!.page
  const editor = team.people[EDITOR]!.page
  const viewer = team.people[VIEWER]!.page
  const each = (pages: Page[]) => Promise.all(pages.map((page) => seen(page, team, word)))

  // Connected for one person: nobody named is no answer
  await openShown(admin, team, knowledge, connectButton(admin))
  await count(admin, space)
  await expect(answer(admin, 'source')).toBeChecked()
  await answer(admin, 'people').check()
  await expect(admin.locator('[data-person-input]')).toBeEnabled()
  await admin.locator('[data-choose-start]').click()
  await expect(admin.locator('[data-readers-fault="people"]')).toHaveText(words('readers.peopleMissing'))
  await expect(admin.locator('[data-person-input]')).toBeFocused()
  await add(admin, VIEWER)
  await expect(admin.locator('[data-reader]')).toHaveCount(1)
  await expectNoSeriousViolations(admin)
  await admin.locator('[data-choose-start]').click()
  await expect(row(admin)).toHaveAttribute('data-knowledge-connected-phase', 'synced', { timeout: 90_000 })

  // The one who is named finds it, and sees how many can
  await openShown(viewer, team, knowledge, row(viewer))
  await expect(async () => expect(await seen(viewer, team, word)).toEqual(THE_FILE)).toPass({ timeout: 60_000 })
  await viewer.locator('[data-knowledge-file-readers-toggle]').click()
  await expect(viewer.locator('[data-knowledge-file-readers-words]')).toHaveText(words('readers.file.people_one', { number: 1 }))
  await expect(row(viewer).locator('[data-knowledge-readers-you]')).toHaveCount(0)
  await expectNoSeriousViolations(viewer)

  // A colleague and the Admin are told why they see nothing, and see nothing
  await openShown(editor, team, knowledge, row(editor))
  expect(await each([editor, admin])).toEqual([NOTHING, NOTHING])
  for (const page of [editor, admin]) {
    await expect(row(page).locator('[data-knowledge-readers-you="not_chosen"]')).toHaveText(words(page === admin ? 'readers.you.notChosenManager' : 'readers.you.notChosen'))
    await expect(page.getByText(`Merger ${space.tag}`)).toHaveCount(0)
  }
  await expect(row(editor).locator('[data-knowledge-readers-change]')).toHaveCount(0)
  await expectNoSeriousViolations(editor)

  // The two change places
  await row(admin).locator('[data-knowledge-readers-change]').click()
  await expect(answer(admin, 'people')).toBeChecked()
  await expect(dialog(admin).locator('[data-reader]')).toHaveCount(1)
  await dialog(admin).locator('[data-reader-off]').click()
  await add(admin, EDITOR)
  await expectNoSeriousViolations(admin)
  await admin.locator('[data-readers-save]').click()
  await expect(dialog(admin)).toHaveCount(0)
  await expect(admin.locator('[data-knowledge-sources-announcement]')).toHaveText(words('readers.dialog.saved', { source: space.name }))
  await expect(row(admin).locator('[data-knowledge-readers-change]')).toBeFocused()
  expect(await each([viewer, editor])).toEqual([NOTHING, THE_FILE])

  // Everyone: only after a second yes
  await row(admin).locator('[data-knowledge-readers-change]').click()
  await answer(admin, 'everyone').check()
  await expect(dialog(admin)).toContainText(words('readers.everyoneProjectWarning', { system: 'Confluence' }))
  await admin.locator('[data-readers-save]').click()
  await expect(admin.locator('[data-readers-fault="sure"]')).toHaveText(words('readers.everyoneMissing'))
  await expect(admin.locator('[data-readers-sure]')).toBeFocused()
  await expectNoSeriousViolations(admin)
  await admin.locator('[data-readers-sure]').check()
  await admin.locator('[data-readers-save]').click()
  await expect(row(admin).locator('[data-knowledge-readers="everyone"]')).toContainText(words('readers.row.everyoneProject'))
  expect(await each([viewer, editor, admin])).toEqual([THE_FILE, THE_FILE, THE_FILE])

  // As in Confluence: closed for all until we know who may open it there, and the Admin sees what and why
  await row(admin).locator('[data-knowledge-readers-change]').click()
  await answer(admin, 'source').check()
  await admin.locator('[data-readers-save]').click()
  await expect(row(admin).locator('[data-knowledge-closed="1"]')).toContainText(words('readers.closed_one', { number: 1 }))
  await row(admin).locator('[data-knowledge-closed-toggle]').click()
  await expect(row(admin).locator('[data-knowledge-closed-list]')).toContainText(`Merger ${space.tag}`)
  await expect(row(admin).locator('[data-knowledge-closed-reason="not_read_yet"]')).toContainText(words('readers.closed.notReadYet'))
  await expectNoSeriousViolations(admin)

  // Then read as there: the colleague may open the space, the other one not, and is told so
  await expect(async () => expect(await seen(editor, team, word)).toEqual(THE_FILE)).toPass({ timeout: 150_000 })
  await editor.locator('[data-knowledge-file-readers-toggle]').click()
  await expect(editor.locator('[data-knowledge-file-readers-words]')).toHaveText(words('readers.file.source_one', { number: 1, system: 'Confluence' }))
  expect(await each([viewer, admin])).toEqual([NOTHING, NOTHING])
  for (const page of [viewer, admin]) {
    await expect(row(page).locator('[data-knowledge-readers-you="no_match"]')).toHaveText(words('readers.you.noMatch', { system: 'Confluence' }))
    await expect(row(page).locator('[data-knowledge-closed]')).toHaveCount(0)
  }
})

/** As if the permissions of the organisation's copies had been read this long ago. */
async function readBefore(team: SpecsTeam, minutes: number): Promise<void> {
  await platformScript(['-e', [
    'const sql = new Bun.SQL(process.env.DATABASE_SYSTEM_URL || process.env.DATABASE_URL, { max: 1 })',
    `await sql\`update knowledge_files set access_checked_at = now() - make_interval(mins => ${minutes}) where org_id = ${'$'}{${JSON.stringify(team.orgId)}} and access_checked_at is not null\``,
    'await sql.end()',
  ].join('\n')])
}

test('the same people as in Confluence: each finds what they may open there, a lost right is lost here, and an answer that does not come is said', async ({ browser, specsTeam }) => {
  test.setTimeout(300_000)
  const team = await specsTeam(browser, [{ email: ADMIN, orgRole: 'admin' }, { email: EDITOR, orgRole: 'editor' }, { email: VIEWER, orgRole: 'viewer' }])
  const { knowledge } = await shop(team, [EDITOR, VIEWER])
  // One page for everybody of the space, one for the colleague alone, and one below that without a restriction of its own
  const tag = randomUUID().slice(0, 8)
  const [name, key, word] = [`Shared ${tag}`, `S${tag.toUpperCase()}`, `quokka${tag}`]
  await order('space', { space: key, name, readers: [READER, EDITOR, VIEWER] })
  const page = async (title: string, parent?: string) => (await order<{ id: string }>('page', { space: key, title: `${title} ${tag}`, body: `<p>The ${word} rule of ${title.toLowerCase()}.</p>`, ...(parent ? { parent } : {}) })).id
  const open = await page('Orders')
  const board = await page('Board')
  await page('Salaries', board)
  const only = (id: string, people: readonly string[] | null) => order('page', { id, readers: people && [READER, ...people] })
  await only(board, [EDITOR])

  const admin = team.people[ADMIN]!.page
  const editor = team.people[EDITOR]!.page
  const viewer = team.people[VIEWER]!.page
  /** The names of the files a person sees, and of those a search finds for them. */
  const finds = async (of: Page) => {
    await reloadShown(of, team, row(of))
    await of.locator('[data-knowledge-search]').fill(word)
    await of.locator('[data-knowledge-search-submit]').click()
    const hits = of.locator('[data-knowledge-hits]')
    await expect(hits.or(of.locator('[data-knowledge-no-hits]')).first()).toBeVisible({ timeout: 15_000 })
    const text = (await hits.isVisible()) ? await hits.innerText() : ''
    return { files: await of.locator('[data-knowledge-file]').count(), hits: ['Orders', 'Board', 'Salaries'].filter((title) => text.includes(`rule of ${title.toLowerCase()}`)) }
  }

  await openShown(admin, team, knowledge, connectButton(admin))
  await count(admin, { key, name })
  await expect(answer(admin, 'source')).toBeChecked()
  await admin.locator('[data-choose-start]').click()
  await expect(row(admin)).toHaveAttribute('data-knowledge-connected-phase', 'synced', { timeout: 90_000 })

  // The permissions came with the copies. The Admin of the organisation has no account there
  await openShown(editor, team, knowledge, row(editor))
  await expect(async () => expect(await finds(editor)).toEqual({ files: 3, hits: ['Orders', 'Board', 'Salaries'] })).toPass({ timeout: 60_000 })
  await openShown(viewer, team, knowledge, row(viewer))
  expect(await finds(viewer)).toEqual({ files: 1, hits: ['Orders'] })
  await expect(viewer.getByText(`Salaries ${tag}`)).toHaveCount(0)
  expect(await finds(admin)).toEqual({ files: 0, hits: [] })
  await expect(row(admin).locator('[data-knowledge-readers-you="no_match"]')).toBeVisible()
  await expect(row(admin).locator('[data-knowledge-closed]')).toHaveCount(0)
  await expectNoSeriousViolations(viewer)

  // The colleague loses the page for a few people, and so the one below it: gone at the next search after the hour, and
  // from the list with it
  await only(board, [VIEWER])
  await readBefore(team, 61)
  expect((await finds(editor)).hits).toEqual(['Orders'])
  expect(await finds(editor)).toEqual({ files: 1, hits: ['Orders'] })
  await expect(editor.locator('[data-knowledge-not-checked]')).toHaveCount(0)

  // Confluence does not answer: what cannot be checked is left out of the answer, which says so
  await readBefore(team, 61)
  const path = `/pages/${open}`
  await order('fail', { match: { path, times: 50 }, fault: { kind: 'slow', ms: 8_000 } })
  try {
    expect((await finds(editor)).hits).toEqual([])
    await expect(editor.locator('[data-knowledge-not-checked]')).toHaveText(words('search.notChecked', { sources: name }))
    await expectNoSeriousViolations(editor)
  } finally {
    await order('fail', { clear: true, path })
  }
  await expect(async () => expect(await finds(editor)).toEqual({ files: 1, hits: ['Orders'] })).toPass({ timeout: 60_000 })
  await expect(editor.locator('[data-knowledge-not-checked]')).toHaveCount(0)
})

test.describe('at 320 px', () => {
  test.use({ viewport: { width: 320, height: 720 } })

  test('by keyboard alone: name a person, look at another answer, and save; nothing is cut off', async ({ page, browser, specsTeam }) => {
    test.setTimeout(180_000)
    const team = await specsTeam(browser, [{ email: VIEWER, orgRole: 'viewer' }])
    const { knowledge } = await shop(team, [])
    const space = await ownSpace()
    await openShown(page, team, knowledge, connectButton(page))
    await count(page, space)
    await page.locator('[data-choose-start]').click()
    await expect(row(page)).toHaveAttribute('data-knowledge-connected-phase', 'synced', { timeout: 90_000 })

    const press = async (key: string) => page.keyboard.press(key)
    /** Forwards, or back with Shift: from the end of a dialog Firefox goes on in its own buttons, not at the top again. */
    const tabTo = async (target: Locator, key: 'Tab' | 'Shift+Tab' = 'Tab') => {
      for (let i = 0; i < 80; i++) {
        if (await target.evaluate((el) => el === document.activeElement).catch(() => false)) return
        await press(key)
      }
      await expect(target).toBeFocused()
    }
    const fits = async () => {
      expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0)
      expect(await page.evaluate(() => [...document.querySelectorAll('[data-dialog-body]')].map((el) => el.scrollWidth - el.clientWidth).filter((n) => n > 0))).toEqual([])
    }
    await reloadShown(page, team, row(page))
    await fits()
    await tabTo(row(page).locator('[data-knowledge-readers-change]'))
    await press('Enter')
    await expect(answer(page, 'source')).toBeChecked()
    await tabTo(answer(page, 'source'))
    await press('ArrowDown')
    await expect(answer(page, 'people')).toBeChecked()
    await expect(page.locator('[data-person-input]')).toBeEnabled()
    await tabTo(page.locator('[data-person-input]'))
    await page.keyboard.type(VIEWER)
    await expect(page.locator('[data-person-option]')).toHaveCount(1)
    await press('Enter')
    await tabTo(page.locator('[data-person-add]'))
    await press('Enter')
    await expect(page.locator('[data-reader]')).toHaveCount(1)
    await fits()
    await expectNoSeriousViolations(page)

    // Another answer and back: the list is as it was. Escape keeps the old answer
    await tabTo(answer(page, 'people'), 'Shift+Tab')
    await press('ArrowDown')
    await expect(answer(page, 'everyone')).toBeChecked()
    await fits()
    await press('ArrowUp')
    await expect(page.locator('[data-reader]')).toHaveCount(1)
    await press('Escape')
    await expect(dialog(page)).toHaveCount(0)
    await expect(row(page).locator('[data-knowledge-readers-change]')).toBeFocused()
    await expect(row(page).locator('[data-knowledge-readers="source"]')).toBeVisible()

    await press('Enter')
    await tabTo(answer(page, 'source'))
    await press('ArrowDown')
    await press('ArrowDown')
    await expect(answer(page, 'everyone')).toBeChecked()
    await tabTo(page.locator('[data-readers-sure]'))
    await press('Space')
    await tabTo(page.locator('[data-readers-save]'))
    await press('Enter')
    await expect(row(page).locator('[data-knowledge-readers="everyone"]')).toBeVisible()
    await expect(row(page).locator('[data-knowledge-readers-change]')).toBeFocused()
    await fits()
  })
})
