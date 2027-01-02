/** What the Runtime itself asks (`@nexgile/agent-spec/own-questions`), on its page, in the list, in the story of the run: in the language of the reader, and apart from the words of others. */
import type { Page } from '@playwright/test'
import { askedAbout, type Language, OWN_KINDS, type OwnKind, ownQuestion, titleOfPress, wordsOfField } from '@nexgile/agent-spec/own-questions'
import { expectAccessible } from './support/axe.ts'
import { type Bench, expect, test } from './support/bench.ts'

const main = (page: Page) => page.getByRole('main')
const h1 = (page: Page) => page.getByRole('heading', { level: 1 })
const fits = (page: Page) => expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0)
const speaks = async (page: Page, language: Language) => page.getByRole('combobox', { name: /^(Language|Sprache)$/ }).selectOption({ en: 'English', de: 'Deutsch' }[language])
const place = (bench: Bench, id = '') => `${bench.address}/areas/finance/inbox${id && `/${id}`}`

const YES_NO = (kind: OwnKind, field: string) => ({ form: { type: 'object', properties: { [field]: { type: 'boolean', title: wordsOfField(kind as 'let_in', field as 'goOn').title } }, required: [field] } })
const choice = (field: { title: string; options: object }, more: object = {}) => ({ form: { type: 'object', properties: { answer: { type: 'string', title: field.title, enum: Object.keys(field.options) }, ...more }, required: ['answer'] }, details: { answer: { options: { ...field.options } } } })
const HANDS = { ...choice(wordsOfField('code', 'answer')) }
const RESTORED = choice(wordsOfField('restored_unclear', 'answer'), { where: { type: 'string', title: wordsOfField('restored_unclear', 'where').title } })
const SOURCES = 'A: Returns\nOwner: returns lead. Version: 3.0, changed on 2027-01-02. Approved until 2027-12-31.\nhttps://acme.test/returns\nDays: 14\n"14 days"\n\nB: Letter\nOwner: sales lead. Version: 1.\nDays: 30\n"thirty days"'
/** Each as the Runtime asks it, and a word of a German page of it. */
const ASKED: Record<OwnKind, { title: string; text: string; form: object; details?: object; system?: string; german: string[] }> = {
  model_of_agent: { ...askedAbout('model_of_agent', { agent: 'Letters', step: 'Write the letter', what: '2 card numbers, 1 × "Customer number"', reasons: '"Export control" says: It goes to Norway.' }), ...YES_NO('model_of_agent', 'letThrough'), german: ['Darf es an das Modell gehen?', '„Export control“ sagt: It goes to Norway.'] },
  model_of_step: { ...askedAbout('model_of_step', { step: 'Sort the mail', what: '1 email address', reasons: null }), ...YES_NO('model_of_step', 'letThrough'), german: ['1 E-Mail-Adresse', 'Bei Nein endet der Schritt.'] },
  let_in: { ...askedAbout('let_in', { workflow: 'Answer a letter', what: '1 sentence with threats (high)', help: true, reasons: null }), ...YES_NO('let_in', 'goOn'), german: ['An diesem Vorgang arbeiten', 'geht die Hilfe vor', '1 Satz mit Drohungen (schwer)'] },
  sentences: { ...askedAbout('sentences', { agent: 'Refunds', without: '1', claims: '2', sentences: 'sentences', have: 'has', percent: '50', least: '80', lines: '1. It is blue.', answer: 'It is here.\n\nIt is blue.' }), ...choice(wordsOfField('sentences', 'answer')), german: ['Was wird aus der Antwort?', 'Sie geht nicht weiter', 'Das sagt keine Quelle:'] },
  deeds: { ...askedAbout('deeds', { agent: 'Refunds', without: '1', noLook: false, lines: '1. You got EUR 200 back.', answer: 'You got EUR 200 back.\n\nHave a nice day.' }), ...choice(wordsOfField('deeds', 'answer')), german: ['oder dass jemand es tun wird', 'Was wird aus der Antwort?', 'You got EUR 200 back.'] },
  deed_text: { ...askedAbout('deed_text', { agent: 'Refunds', action: 'Send a mail', without: '1', noLook: false, lines: '1. You got EUR 200 back.', answer: 'You got EUR 200 back.\n\nYour lamp was broken.' }), ...choice(wordsOfField('deed_text', 'answer')), german: ['bevor der Text hinausgeht', 'Was wird daraus?', 'Your lamp was broken.'] },
  asks: { ...askedAbout('asks', { agent: 'Refunds', open: '1', leftOut: true, noReading: false, lines: '1. Please send the invoice.\n   This is asked: send the invoice', answer: 'It comes on Friday.\n\nHave a nice day.' }), ...choice(wordsOfField('asks', 'answer')), german: ['Was wird aus der Antwort?', 'Der Agent schreibt sie noch einmal', 'It comes on Friday.'] },
  asks_text: { ...askedAbout('asks_text', { agent: 'Refunds', action: 'Send a mail', open: '1', leftOut: true, noReading: false, lines: '1. Please send the invoice.', answer: 'It comes on Friday.' }), ...choice(wordsOfField('asks_text', 'answer')), german: ['It comes on Friday.'] },
  sources: { ...askedAbout('sources', { fields: 'Days', sources: SOURCES }), form: { type: 'object', properties: { right: { type: 'string', title: 'What holds', enum: ['a', 'b', 'none'] } }, required: ['right'] }, details: { right: { options: { a: 'A: Returns', b: 'B: Letter', none: 'None of the two' } } }, german: ['Was gilt', 'B: Letter', 'Keine von beiden', 'Zuständig: returns lead', '"thirty days"'] },
  plan: { ...askedAbout('plan', { workers: '2', most: '10', atOnce: '3', goal: 'A list of all suppliers', why: 'Each country by itself.', jobs: '1. Read\nRead the register\n(2 workers, one for each: DE, AT)' }), title: 'Check the suppliers', ...choice(wordsOfField('plan', 'answer')), german: ['Damit beginnen', '2 von höchstens 10', 'Each country by itself.', '(2 Teilagenten, einer für jedes: DE, AT)'] },
  restored_not_there: { ...askedAbout('restored_not_there', { action: 'Book the refund', key: 'R-77', later: true, why: 'The read "find-refund" does not show it.' }), ...RESTORED, german: ['Gar nicht tun', 'geschieht sie ohne weitere Frage', 'Das Lesen „find-refund“ zeigt sie nicht.'] },
  restored_unclear: { ...askedAbout('restored_unclear', { action: 'Book the refund', key: 'R-77', why: 'The bank says: later.' }), ...RESTORED, german: ['Sehen Sie im Geschäftssystem nach.', 'The bank says: later.'] },
  file_password: { ...askedAbout('file_password', { file: 'Statement of May.pdf' }), ...choice(wordsOfField('file_password', 'answer')), german: ['„Statement of May.pdf“', 'das Passwort wird nirgends aufgeschrieben'] },
  account: { ...askedAbout('account', { system: 'Workspace (team-mail)', link: 'https://console.example.test/connect?area=finance' }), ...YES_NO('account', 'connected'), german: ['Mein Konto ist verbunden', 'https://console.example.test/connect?area=finance', 'Sagen Sie hier Nein'] },
  sign_in: { ...askedAbout('sign_in', { step: 'Order', site: 'shop.example.test' }), ...HANDS, german: ['Ist es erledigt?', 'Es geht nicht', 'melden Sie sich dort selbst an'] },
  code: { ...askedAbout('code', { step: 'Order', site: 'shop.example.test' }), ...HANDS, german: ['Es ist erledigt', 'Der Code wird nirgends aufgeschrieben.'] },
  system: { ...askedAbout('system', { system: 'rooms', tool: 'Book a room', message: 'On which floor?' }), form: { type: 'object', properties: { floor: { type: 'string', title: 'Floor' } } }, system: 'rooms', german: ['On which floor?', 'Floor', 'Vom System „rooms“. Niemand hier hat diese Worte geprüft.', 'Schreiben Sie nie ein Passwort'] },
}

/** The words of the Runtime stand on the page, and only what others have written stands in the frame. */
async function readsAs(page: Page, language: Language, kind: OwnKind): Promise<void> {
  const own = ownQuestion(language, ASKED[kind])!
  await expect(h1(page)).toHaveText(own.title)
  const frames = main(page).locator('figure')
  await expect(frames).toHaveCount(own.theirs ? 1 : 0)
  const inLines = (text: string) => text.split('\n').map((line) => line.trim()).filter(Boolean)
  // the title of a plan is the same in both languages, and the texts of the other one take a moment
  await expect(main(page)).toContainText(inLines(own.said)[0]!)
  const all = await main(page).innerText()
  for (const line of inLines(own.said)) expect(all).toContain(line)
  if (!own.theirs) return
  await expect(frames.locator('figcaption')).toContainText(own.theirs.from)
  const framed = await frames.innerText()
  for (const line of inLines(own.theirs.text)) expect(framed).toContain(line)
  for (const line of inLines(own.said)) expect(framed).not.toContain(line)
}

for (const kind of OWN_KINDS) {
  test(`${kind}: a German reads it in German, and somebody else in English, with the words of others as they are`, async ({ context, bench }) => {
    const role = `lead-${crypto.randomUUID().slice(0, 8)}`
    const { german, ...question } = ASKED[kind]
    const { id } = await bench.tell('question', { role, caseKey: `Q-${role}`, ...question })
    await bench.signInAs(context, 'Mia', { finance: [role, 'operator'] })
    const page = await context.newPage()
    await page.goto(place(bench, id))
    await readsAs(page, 'en', kind)
    await speaks(page, 'de')
    await readsAs(page, 'de', kind)
    for (const words of german) await expect(main(page)).toContainText(words)
    await expectAccessible(page)
    await page.setViewportSize({ width: 320, height: 800 })
    await fits(page)
    await page.setViewportSize({ width: 1280, height: 800 })

    // the list has the same title
    await page.goto(place(bench))
    await expect(main(page).getByRole('link', { name: ownQuestion('de', question)!.title })).toHaveCount(1)
  })
}

test('the answer stands in the story of the run with the names of its fields, in both languages', async ({ context, bench }) => {
  const role = `lead-${crypto.randomUUID().slice(0, 8)}`
  const { german: _, ...question } = ASKED.model_of_agent
  const { id } = await bench.tell('question', { role, caseKey: `Q-${role}`, ...question })
  await bench.signInAs(context, 'Mia', { finance: [role, 'operator'] })
  const page = await context.newPage()
  await page.goto(place(bench, id))
  await speaks(page, 'de')
  await main(page).getByRole('radio', { name: 'nein' }).check()
  // a page takes no answer in its first 0.7 seconds
  await page.waitForTimeout(750)
  await main(page).getByRole('button', { name: 'Antwort senden' }).click()
  await expect(main(page)).toContainText(`„${ownQuestion('de', question)!.title}“`)
  await page.goto(place(bench, id))
  await expect(main(page)).toContainText('Darf es an das Modell gehen?')
  await main(page).getByRole('link', { name: `Q-${role}` }).click()
  await expect(main(page)).toContainText('Darf das an das Modell des Agenten „Letters“ gehen: 2 Kartennummern, 1 × „Customer number“?')
  await expect(main(page)).toContainText(/Darf es an das Modell gehen:?\s*nein/)
  await expect(main(page)).not.toContainText('letThrough')
  await speaks(page, 'en')
  await expect(main(page)).toContainText(/May it go to the model:?\s*no/)
})

test('a press on a computer has its title in the language of the reader, and a question of a package stays as it is', async ({ context, bench }) => {
  const role = `lead-${crypto.randomUUID().slice(0, 8)}`
  const { id } = await bench.tell('ask', { role, title: titleOfPress('Order at the shop', 'Buy now'), amount: null })
  const { id: ofPackage } = await bench.tell('question', { role, title: 'May the agent pay this?', text: 'Look at the invoice.', form: { type: 'object', properties: { letThrough: { type: 'boolean', title: 'Pay it' } } } })
  await bench.signInAs(context, 'Mia', { finance: [role, 'approver'] })
  const page = await context.newPage()
  await page.goto(place(bench))
  await speaks(page, 'de')
  await expect(main(page).getByRole('link', { name: 'Order at the shop: „Buy now“ drücken' })).toHaveCount(1)
  await page.goto(place(bench, id))
  await expect(h1(page)).toHaveText('Order at the shop: „Buy now“ drücken')
  await page.goto(place(bench, ofPackage))
  await expect(h1(page)).toHaveText('May the agent pay this?')
  await expect(main(page).locator('figure')).toContainText('Look at the invoice.')
  await expect(main(page).locator('figcaption')).toContainText('Von außen, als Text gezeigt')
  await expect(main(page)).toContainText('Pay it')
})
