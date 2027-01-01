/**
 * What people wrote down before there was a company map (CMP-6, docs/cloud/company-map-notes.md) on the local stack.
 *
 * - The normal way: a note of Mia becomes an entry, a term of Eddie says something else, somebody decides, and the note and the term show the text of the map where they always stood.
 * - On a phone, in both themes: the line breaks while somebody decides, somebody else is faster, and whoever may only read is offered nothing.
 * - Both forms say that the map knows a word already, a text that stands in the map is not changed there, and without the switch everything is as it was before.
 */
import { setCompanyMap } from './support/company-map-ask.ts'
import { approveAll, asPerson, openEntry, sendDrafts } from './support/company-map.ts'
import { approveEntry, becomes, noteRow, notesPath, termsPath, withPlaces, words, writeNote, writeTerm, type Written } from './support/company-map-notes.ts'
import { closeShop, setDatabases } from './support/databases.ts'
import { dialog, inBothThemes, open as openDatabase, shot, WIDE } from './support/databases-page.ts'
import { expect, signInAs, test } from './support/fixtures.ts'
import { STAGING_DIR } from './support/people.ts'
import { platformClient } from './support/platform.ts'
import { en } from './support/session-checks.ts'
import { expectNoSidewaysScroll } from './studio/support/studio.ts'

const [MIA, EDDIE, ADAM, VICTOR] = ['member@acme.test', 'editor@acme.test', 'admin@acme.test', 'viewer@acme.test']
const PHONE = { width: 390, height: 844 }
let places: Written | undefined
test.beforeEach(async ({ page }) => {
  test.skip(!!STAGING_DIR(), 'it changes a switch, which the staging run may not')
  // the program reads once a minute
  test.slow()
  await page.setViewportSize(WIDE)
})
test.afterEach(async ({ page, org }) => {
  await page.unrouteAll({ behavior: 'ignoreErrors' })
  await page.goto('about:blank').catch(() => {})
  await signInAs(page, org.owner.email, '/unsubscribe')
  await Promise.all([setCompanyMap(page, org, false), setDatabases(page.request, org, false)])
  if (places) await closeShop(places.shop)
  places = undefined
})

const NINETY = 'One with a paid order in the last 90 days, without the customers of tests.'
const TWELVE = 'Customer with an order in the last 12 months.'
const KEY = 'word/active-customer'
const ACTIVE = { kind: 'word' as const, content: { id: 'active-customer', title: 'Active customer', description: NINETY, source: { kind: 'person', ref: 'Olivia' } } }

test('a note becomes an entry, a term says something else, somebody decides, and both show the text of the map', async ({ page, org, addMember }) => {
  await addMember(org, MIA, 'editor')
  const eddie = await addMember(org, EDDIE, 'editor')
  places = await withPlaces(page, org, [eddie])
  const note = await writeNote(org, places, MIA, { term: 'Active customer' }, NINETY)
  await becomes(page, org, note.id, 'proposed')
  await approveEntry(page, org, KEY)
  await becomes(page, org, note.id, 'taken_over')
  const term = await writeTerm(org, places, EDDIE, 'Active customer', TWELVE)
  await becomes(page, org, term.id, 'differs')

  await openEntry(page, org, KEY)
  const from = page.locator('[data-entry-part="source"]')
  await expect(from.locator('[data-contradictions]')).toHaveText(words('contradictions_one', { number: '1' }))
  await expect(from.locator('[data-note]')).toHaveCount(2)
  // what has to be decided stands first
  await expect(from.locator('[data-note]').first()).toContainText(`Term in Specs, project Shop, Eddie Editor: ${TWELVE}`)
  await shot(page, 'entry')
  await from.locator('[data-ask-writer]').click()
  await expect(from.locator('[data-note-facts]')).toContainText('Eddie Editor was asked about it on')
  await from.locator('[data-decide-note]').click()
  await shot(page, 'decide')
  await dialog(page, 'decide-note').locator('[data-right="entry"]').check()
  await dialog(page, 'decide-note').locator('[data-decide-note-now]').click()
  await expect(dialog(page, 'decide-note')).toHaveCount(0)
  await expect(from.locator('[data-contradictions]')).toHaveCount(0)
  await expect(from.locator('[data-note-state="taken_over"]')).toHaveCount(2)
  await shot(page, 'entry-after')

  await page.goto(notesPath(org))
  await expect(noteRow(page, TWELVE)).toBeVisible()
  await shot(page, 'list')

  await openDatabase(page, org, places.connectionId)
  await page.locator('[data-notes]').scrollIntoViewIfNeeded()
  await shot(page, 'database')
  await page.goto(termsPath(org))
  await expect(page.locator('[data-term-row="Active customer"]')).toContainText(NINETY)
  await shot(page, 'terms')
})

test('on a phone the choice stays when the line breaks, whoever was slower is told so, and a reader is offered nothing', async ({ page, org, addMember, browser, consoleGuard }) => {
  consoleGuard.allow(/ERR_CONNECTION_FAILED/)
  consoleGuard.allow(/409 \(Conflict\)/)
  await addMember(org, ADAM, 'admin')
  await addMember(org, VICTOR, 'viewer')
  const eddie = await addMember(org, EDDIE, 'editor')
  places = await withPlaces(page, org, [eddie])
  await sendDrafts(page, org, [ACTIVE])
  await asPerson(browser, org, ADAM, (his) => approveAll(his, org, [KEY]))
  const term = await writeTerm(org, places, EDDIE, 'Active customer', TWELVE)
  const note = await becomes(page, org, term.id, 'differs')

  await asPerson(browser, org, VICTOR, async (his) => {
    await expect(his.locator(`[data-note="${term.id}"]`)).toContainText(TWELVE)
    await expect(his.locator('[data-decide-note], [data-ask-writer]')).toHaveCount(0)
  }, `entry=${KEY}`)

  await page.setViewportSize(PHONE)
  await openEntry(page, org, KEY)
  const from = page.locator('[data-entry-part="source"]')
  await expect(from.locator('[data-note]')).toHaveCount(1)
  await expectNoSidewaysScroll(page, 'the entry on a phone')
  await inBothThemes(page)
  await from.scrollIntoViewIfNeeded()
  await shot(page, 'phone-entry', false)
  await from.locator('[data-decide-note]').click()
  const decide = dialog(page, 'decide-note')
  await expectNoSidewaysScroll(page, 'the question on a phone')
  await inBothThemes(page)
  await decide.locator('[data-right="both"]').check()
  await shot(page, 'phone-decide', false)
  await page.route(`**/company-map/notes/${note.id}`, (route) => route.abort('connectionfailed'))
  await decide.locator('[data-decide-note-now]').click()
  await expect(decide.getByRole('alert')).toBeVisible()
  await expect(decide.locator('[data-right="both"]')).toBeChecked()
  await shot(page, 'phone-no-line', false)
  await page.unrouteAll({ behavior: 'wait' })

  // in the meantime Adam decides
  await asPerson(browser, org, ADAM, async (his) => {
    await platformClient(his.request).call('companyMapNotes.decide', { params: { orgId: org.id, noteId: note.id! }, body: { right: 'entry', expectedVersion: note.version! } })
  })
  await decide.locator('[data-decide-note-now]').click()
  await expect(decide.getByRole('alert')).toContainText(words('refused.changed'))
  await expect(decide.locator('[data-decide-note-now]')).toBeDisabled()
  await shot(page, 'phone-slower', false)
  await page.keyboard.press('Escape')
  await expect(decide).toHaveCount(0)
  await expect(from.locator('[data-note-facts]')).toContainText('Adam Admin decided this on')
  await expect(from.locator('[data-note-state="taken_over"]')).toHaveCount(1)

  await page.goto(notesPath(org))
  await expect(noteRow(page, TWELVE)).toBeVisible()
  await expectNoSidewaysScroll(page, 'the list on a phone')
  await inBothThemes(page)
})

test('both forms say that the map knows a word, a text of the map is not changed there, and without the switch all is as before', async ({ page, org, addMember, browser }) => {
  await addMember(org, ADAM, 'admin')
  await addMember(org, MIA, 'editor')
  places = await withPlaces(page, org)
  await sendDrafts(page, org, [ACTIVE])
  await asPerson(browser, org, ADAM, (his) => approveAll(his, org, [KEY]))
  const note = await writeNote(org, places, MIA, { term: 'active customers' }, NINETY)
  const own = 'Goods that came back within 30 days.'
  await writeTerm(org, places, org.owner.email, 'Return', own)
  await becomes(page, org, note.id, 'taken_over')

  const notes = page.locator('[data-notes]')
  const known = page.locator('[data-known-word]')
  await openDatabase(page, org, places.connectionId)
  await expect(notes.locator('[data-on-map="taken_over"]')).toBeVisible()
  await page.locator('[data-add-note]').click()
  const form = dialog(page, 'data-note')
  await form.locator('[data-choice="term"]').check()
  await form.locator('[data-note-term]').fill('ACTIVE  customer')
  await expect(known).toContainText(NINETY)
  await expect(known.getByRole('link')).toHaveText('Active customer')
  await inBothThemes(page)
  await shot(page, 'note-form', false)
  await form.locator('[data-note-term]').fill('A word that nobody knows')
  await expect(known).toHaveCount(0)
  await page.keyboard.press('Escape')
  await notes.locator('[data-change-note]').click()
  await expect(form.locator('[data-note-text]')).toHaveAttribute('readonly', '')
  await expect(form.locator('[data-in-map]')).toContainText(en('companyMap.onMap.changeThere'))
  await shot(page, 'note-in-map', false)

  await page.goto(termsPath(org))
  await page.locator('[data-term-add]').first().click()
  const term = page.locator('[data-term-form="add"]')
  await term.locator('[data-term-field="term"]').fill('active customer')
  await expect(known).toContainText(NINETY)
  await inBothThemes(page)
  await shot(page, 'term-form', false)

  await setCompanyMap(page, org, false)
  await openDatabase(page, org, places.connectionId)
  await expect(notes).toContainText(NINETY)
  await expect(page.locator('[data-on-map]')).toHaveCount(0)
  await notes.locator('[data-change-note]').click()
  await expect(form.locator('[data-note-text]')).not.toHaveAttribute('readonly', '')
  await page.goto(termsPath(org))
  await expect(page.locator('[data-term-row="Return"]')).toContainText(own)
  await page.locator('[data-term-add]').first().click()
  await term.locator('[data-term-field="term"]').fill('active customer')
  await expect(page.locator('[data-on-map], [data-known-word]')).toHaveCount(0)
})
