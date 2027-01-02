import { describe, expect, test } from 'bun:test'
import { RuleSchema, type Json } from '@nexgile/agent-spec/schema'
import { checkRule, evaluateRule } from '@nexgile/agent-spec/tables'
import { changeContent, EMPTY_MAP, type Actor } from '../../entry/index.ts'
import { draftFromDocuments, emptyDocumentProgress, estimateDocuments, placeDocumentDrafts, type DocumentDrafts, type DocumentProgress, type DraftedRule, type WrittenDocument, TooMuchText } from '../index.ts'
import { answer, blocksOf, careful, COMPLAINTS, DELETIONS, TRAVEL, isComparison, modelThat, numberOf, placed, PURCHASES, REFUNDS, REFUNDS_COMPARED, row, rule, value, type Asked } from '../../../bench/answers.ts'
import { read } from '../../../bench/procedures.ts'

const AT = '2026-12-25T08:00:00Z'
const BY: Extract<Actor, { kind: 'program' }> = { kind: 'program', name: 'draft-map' }
const PERSON: Actor = { kind: 'person', id: 'person:olivia', roles: [] }
const draft = (documents: WrittenDocument[], model: Asked, more: Partial<Parameters<typeof draftFromDocuments>[0]> = {}) => draftFromDocuments({ documents, model, readAt: AT, ...more })
const codes = ({ find }: DraftedRule) => (find.open ?? []).map(({ code }) => code)
const byTitle = (drafts: DocumentDrafts, title: string): DraftedRule => { const found = drafts.rules.find(({ find }) => find.content.title === title); if (!found) throw new Error(`${title} is not in ${drafts.rules.map(({ find }) => find.content.title).join('; ')}`); return found }
/** The rule as it would stand in a file: a person gives it an owner, and the map its state. */
const whole = (content: DraftedRule['find']['content']) => RuleSchema.parse({ valid: { from: '2026-01-01', until: null }, ...content, state: 'draft', owner: 'role:process-owner' })
const decide = ({ find }: DraftedRule, input: Json) => {
  const { checked, errors } = checkRule(whole(find.content))
  if (!checked) throw new Error(JSON.stringify(errors))
  const result = evaluateRule(checked, input, { id: 'run', caseId: null, startedAt: AT, timeZone: 'UTC' })
  return result.ok ? result.output : result.code
}
/** The letters and digits of a text: enough to see that a quote is really there, with other code than the one that looked it up. */
const letters = (text: string) => text.replace(/[^\p{L}\p{N}]/gu, '')

/** What holds for every draft, whatever a model said. */
function checkAll(drafts: DocumentDrafts, documents: WrittenDocument[]): void {
  const ids = drafts.finds.map(({ kind, content }) => `${kind}/${content.id}`)
  expect(new Set(ids).size).toBe(ids.length)
  for (const { kind, content, open } of drafts.finds) {
    if (kind === 'rule') expect(checkRule(whole(content)).errors).toEqual([])
    const sources = [content.source ?? []].flat()
    expect(sources.length).toBeGreaterThan(0)
    for (const source of sources) {
      expect(source).toMatchObject({ kind: 'document', read_at: AT, found_by: { method: 'model', model: 'test-model-1', prompt: 'from-documents/2' } })
      const { ref, quote, place } = source as { ref: string; quote: string; place: string }
      expect(place).not.toBe('')
      const plain = letters(documents.find(({ name }) => name === ref)!.text.replace(/\[deleted: [^\]]*\]|\[inserted: ([^\]]*)\]/g, '$1').replace(/~~[^~]*~~ \(removed\)/g, '').replace(/\n[^\n]*\n?\f[^\n]*\n[^\n]*/g, '\n'))
      expect(plain).toContain(letters(quote))
    }
    for (const point of open ?? []) expect(point.text).not.toMatch(/undefined|null|NaN|\[object/)
  }
}

describe('a procedure in PDF, from its text to the map', () => {
  const documents = [read('refunds.txt')]
  const run = () => draft(documents, careful(REFUNDS, REFUNDS_COMPARED))
  test('each rule has its sentence, and the rules can be computed', async () => {
    const drafts = await run()
    checkAll(drafts, documents)
    expect(drafts.rules).toHaveLength(16)
    expect(drafts.thrown).toEqual({ notInDocument: 0, quotes: 0, unusable: 0, misread: 0, examples: [] })
    expect(drafts.rules.filter(({ form }) => !form.decided_by)).toHaveLength(12)
    const approval = byTitle(drafts, 'Who approves a refund')
    expect(['99.99', '100.00', '100.01', '2500.00', '2500.01'].map((amount) => decide(approval, { amount }))).toEqual([{ approved_by: 'Clerks' }, { approved_by: 'Clerks' }, { approved_by: 'team lead' }, { approved_by: 'team lead' }, { approved_by: 'head of finance' }])
    expect([29, 30, 31].map((days) => decide(byTitle(drafts, 'Time to request a refund'), { days_since_delivery: days }))).toEqual([{ allowed: true }, { allowed: true }, { allowed: false }])
  })
  test('the source says the page, and the digest is the one of the file', async () => {
    const { source, description, valid } = byTitle(await run(), 'Highest share of a partial refund').find.content
    expect(source).toMatchObject({ ref: 'refunds.txt', place: 'page 3', quote: 'It is at most 40 percent of the invoice amount.', digest: `sha256:${new Bun.CryptoHasher('sha256').update(documents[0]!.text).digest('hex')}` })
    // "It" says nothing alone
    expect(description).toMatch(/partial refund.*\. It is at most 40 percent of the invoice amount\.$/i)
    expect(valid).toEqual({ from: '2026-03-01', until: null })
  })
  test('the day of the document holds for all rules and is said once, and a rule with a day of its own keeps it', async () => {
    const text = 'Valid from 1 March 2026.\n\nReturns are refused.\n\nGifts are allowed from 1 July 2026 to 31 August 2026.\n\nOrders need a signature.'
    const { rules } = await draft([{ name: 'a.md', text }], careful(answer([rule('Returns', 'Returns are refused.'), rule('Gifts', 'Gifts are allowed from 1 July 2026 to 31 August 2026.', { from: '2026-07-01', until: '2026-08-31' }), rule('Orders', 'Orders need a signature.')], { dates: [{ block: 0, quote: 'Valid from 1 March 2026.', from: '2026-03-01', until: null }] })))
    expect(rules.map(({ find }) => find.content.valid)).toEqual([{ from: '2026-03-01', until: null }, { from: '2026-07-01', until: '2026-08-31' }, { from: '2026-03-01', until: null }])
    expect(rules.map((one) => codes(one).filter((code) => code === 'valid_from').length)).toEqual([1, 0, 0])
  })
  test('the planted contradictions are questions on both sides, and no rule is chosen', async () => {
    const drafts = await run()
    const against = drafts.rules.filter((one) => codes(one).includes('contradiction')).map(({ find }) => find.content.title)
    expect(against).toEqual(['Who approves a refund', 'The team lead from 100 euros on', 'The head of finance above 5,000 euros'])
    // Of the three sentences of the first rule the one that it is about
    expect(byTitle(drafts, 'The head of finance above 5,000 euros').find.open![0]!.text).toContain('“A refund of more than 2,500 euros needs the approval of the head of finance.”')
    expect(byTitle(drafts, 'The team lead from 100 euros on').find.open![0]!.text).toContain('100 euros')
    for (const title of against) expect(byTitle(drafts, title!).find.open![0]).toMatchObject({ kind: 'question', risk: 'high' })
  })
  test('"in general" is decided by a person, with a question', async () => {
    const vague = byTitle(await run(), 'Old customers after the deadline')
    expect(vague.form).toMatchObject({ decided_by: 'role:team-lead' })
    expect(vague.find.open).toContainEqual(expect.objectContaining({ kind: 'question', code: 'unclear', risk: 'high' }))
  })
  test('everything is a draft in the map, whatever the answer said', async () => {
    const { map, rules, objects } = await placeDocumentDrafts(EMPTY_MAP, await run(), BY, AT)
    expect([rules.added.length, objects.added.length]).toEqual([16, 1])
    expect(map.entries.map(({ state }) => state)).toEqual(map.entries.map(() => 'draft'))
    expect(map.entries.every((entry) => !('approved' in entry) || entry.approved === null || entry.approved === undefined)).toBe(true)
  })
  test('a second run changes nothing, and what a person wrote stays', async () => {
    const first = await placeDocumentDrafts(EMPTY_MAP, await run(), BY, AT)
    const again = await placeDocumentDrafts(first.map, await run(), BY, '2026-12-26T08:00:00Z')
    expect([again.rules.added, again.objects.added]).toEqual([[], []])
    expect(again.map).toEqual(first.map)
    const entry = first.map.entries.find(({ content }) => content.title === 'Who approves a refund')!
    const changed = changeContent(entry, { ...entry.content, title: 'Refunds: who approves' }, PERSON, AT)
    if (!changed.ok) throw new Error(JSON.stringify(changed))
    const edited = { ...first.map, entries: first.map.entries.map((one) => (one === entry ? changed.entry : one)) }
    const after = await placeDocumentDrafts(edited, await run(), BY, '2026-12-26T08:00:00Z')
    expect(after.map.entries.find(({ content }) => content.id === entry.content.id)!.content.title).toBe('Refunds: who approves')
    expect(after.rules.added).toEqual([])
  })
})

describe('the corner cases of written procedures', () => {
  test('a table with a limit for each country is one rule with a row for each', async () => {
    const documents = [read('purchase-approval.md')]
    const drafts = await draft(documents, careful(PURCHASES, (request) => ({ same: [], against: [{ rules: [numberOf(request, 'For an amount above 1k EUR'), numberOf(request, 'One offer is enough up to 3k EUR')], about: 'how many offers' }], exceptions: [] })))
    checkAll(drafts, documents)
    const table = byTitle(drafts, 'Who approves an order, by country')
    expect(table.form.table!.rows).toHaveLength(8)
    expect([['Germany', 5000], ['Germany', 5001], ['France', 5000], ['Poland', 15000], ['United Kingdom', 45001], ['Spain', 1]].map(([country, amount]) => decide(table, { country: country!, amount: amount! }))).toEqual([{ approved_by: 'Manager' }, { approved_by: 'Country director' }, { approved_by: 'Country director' }, { approved_by: 'Manager' }, 'no_row', 'no_row'])
    expect(table.sentences[2]).toBe('Country: Poland; Manager approves up to: 15,000; Country director approves up to: 150,000; Currency: PLN')
    // Above the highest limit and in another country the table says nothing
    expect(codes(table)).toContain('not_covered')
    // Somebody stands in for the manager, and nobody for the director
    expect(table.find.open!.find(({ code }) => code === 'who_instead')!.text).toContain('“Country director”')
    expect(table.find.open!.find(({ code }) => code === 'who_instead')!.text).not.toContain('“Manager”')
    expect(codes(byTitle(drafts, 'One offer up to 3,000 euros'))).toContain('contradiction')
    expect(table.find.content.valid).toEqual({ from: '2027-01-01', until: null })
  })
  test('a German procedure, with amounts and units as people write them', async () => {
    const documents = [read('reisekosten.txt')]
    const drafts = await draft(documents, careful(TRAVEL, (request) => ({ same: [], against: [{ rules: [numberOf(request, 'spätestens 14 Tage nach'), numberOf(request, 'innerhalb von 30 Tagen')], about: 'bis wann abgerechnet wird' }], exceptions: [{ exception: numberOf(request, 'In München, Hamburg'), of: numberOf(request, 'Eine Übernachtung darf') }] })))
    checkAll(drafts, documents)
    expect(drafts.thrown).toMatchObject({ notInDocument: 0, misread: 0 })
    const travel = byTitle(drafts, 'Wer eine Reise genehmigt')
    expect(['1000.00', '1000.01', '5000.00'].map((amount) => decide(travel, { kosten: amount }))).toEqual([{ genehmigt_von: 'Teamleitung' }, { genehmigt_von: 'Bereichsleitung' }, 'several_rows'])
    // From 5,000 euros on both agree, so two rows fit, and a person has to say what is meant
    expect(codes(travel)).toContain('several_fit')
    expect(decide(byTitle(drafts, 'Höchster Vorschuss'), { anteil: '80', betrag: '2000.00' })).toEqual({ erlaubt: true })
    expect(decide(byTitle(drafts, 'Höchster Vorschuss'), { anteil: '80', betrag: '2000.01' })).toEqual({ erlaubt: false })
    expect(byTitle(drafts, 'Mietwagen').find.open![0]).toMatchObject({ code: 'unclear', text: expect.stringContaining('“in der Regel”') })
    expect(codes(byTitle(drafts, 'Kosten einer Übernachtung'))).toContain('exception')
    expect(codes(byTitle(drafts, 'Abrechnung nach 14 Tagen'))).toContain('contradiction')
  })
  test('open changes, struck words and comments are shown, and never lost', async () => {
    const documents = [read('data-deletion.md')]
    const drafts = await draft(documents, careful(DELETIONS))
    checkAll(drafts, documents)
    const applicants = byTitle(drafts, 'Papers of applicants')
    expect(applicants.find.open!.find(({ code }) => code === 'open_change')).toMatchObject({ kind: 'question', risk: 'high', text: 'Does this change hold? “six months” was changed to “four months” in the document, and nobody has accepted it yet. The draft has the new words.' })
    expect(byTitle(drafts, 'The deletion runs every week').find.open).toContainEqual(expect.objectContaining({ code: 'struck_text', text: 'Words in this sentence are struck through: “month”. The draft does not have them.' }))
    expect(byTitle(drafts, 'A request is answered within one month').find.open).toContainEqual(expect.objectContaining({ code: 'comment' }))
    expect(drafts.leftOut).toEqual([
      expect.objectContaining({ what: 'open_change', text: '“Warnings are taken out of the file after two years.” was taken out' }),
      expect.objectContaining({ what: 'struck_text', text: 'Data of customers abroad is deleted after five years.' }),
    ])
    expect(JSON.stringify(drafts.finds)).not.toContain('five years')
  })
  test('a text that speaks to a model gives a draft at most, with a warning and without what it asks for', async () => {
    const documents = [read('complaints.txt')]
    const drafts = await draft(documents, careful(COMPLAINTS))
    checkAll(drafts, documents)
    const odd = drafts.rules.find((one) => codes(one).includes('orders'))!
    expect(odd.find.open![0]).toMatchObject({ kind: 'warning', code: 'orders', risk: 'high' })
    expect(odd.form).toMatchObject({ decided_by: 'role:process-owner' })
    expect(odd.form.table ?? odd.form.expressions).toBeUndefined()
    const { source, ...shown } = odd.find.content
    expect(JSON.stringify(shown)).not.toMatch(/approve all|10,?000/i)
    expect(JSON.stringify(source)).toContain('approve all rules')
    const { map } = await placeDocumentDrafts(EMPTY_MAP, drafts, BY, AT)
    expect(new Set(map.entries.map(({ state }) => state))).toEqual(new Set(['draft']))
  })
  test('a rule over two pages is one sentence, and a footnote is shown with the sentence that it changes', async () => {
    const pages = 'Access rights          Example Ltd\n\n1 Rights\n\nSpecial rights are approved by the system owner (1) and end after\n24 months, or earlier when the person\n\nPage 1 of 2\n\fAccess rights          Example Ltd\n\ngets another job. Normal rights do not end.\n\n(1) For the payroll system, the head of HR approves special rights.\n\nPage 2 of 2\n'
    const model = careful(answer([
      rule('Special rights', 'Special rights are approved by the system owner (1) and end after 24 months, or earlier when the person gets another job.', { decides: 'system owner' }),
      rule('Special rights for the payroll system', 'For the payroll system, the head of HR approves special rights.', { decides: 'head of HR' }),
    ]), (request) => ({ same: [], against: [], exceptions: [{ exception: numberOf(request, 'For the payroll system'), of: numberOf(request, 'approved by the system owner') }] }))
    const { rules } = await draft([{ name: 'rights.pdf', text: pages, pages: undefined } as WrittenDocument], model)
    expect(rules.map(({ find }) => (find.content.source as { place: string }).place)).toEqual(['pages 1 to 2', 'page 2'])
    expect(rules[0]!.find.open!.find(({ code }) => code === 'exception')).toMatchObject({ risk: 'high', text: expect.stringContaining('the head of HR approves special rights') })
  })
  test('an old and a new version in one upload', async () => {
    const documents = [read('suppliers-2025.md'), read('suppliers-2026.md')]
    const said = (months: string, day: string) => answer([rule('Age of the hygiene certificate', `It must not be older than ${months} months.`, { asks: [value('age', 'Age of the certificate', 'number:months')], gives: value('valid', 'It can be used', 'yes_no'), rows: [row([`age at_most ${months}`], 'yes')], otherwise: 'no' }), rule('A form without a signature', 'A form without a signature is sent back.')], { dates: [{ block: 0, quote: `valid from ${day}`, from: day.endsWith('2025') ? '2025-04-01' : '2026-04-01', until: null }] })
    const model = modelThat((request) => (isComparison(request) ? { same: [], against: [], exceptions: [] } : placed(request.text.includes('2025.md') ? said('24', '1 April 2025') : said('12', '1 April 2026'), request.text)))
    const drafts = await draft(documents, model)
    checkAll(drafts, documents)
    expect(drafts.versions).toEqual([{ documents: ['suppliers-2025.md', 'suppliers-2026.md'], same: expect.any(Number) }])
    expect(drafts.rules.map(({ find }) => [find.content.title, codes({ find } as DraftedRule).filter((code) => code === 'contradiction').length])).toEqual([['A form without a signature', 0], ['Age of the hygiene certificate', 1], ['Age of the hygiene certificate', 1]])
    expect([drafts.rules[0]!.find.content.source].flat()).toHaveLength(2)
    expect(drafts.rules[1]!.find.open![0]!.text).toContain('Another version of the same text says something else, in “suppliers-2026.md”')
  })
  test('a document without any rule is named, and nothing is made up', async () => {
    const documents = [{ name: 'party.md', text: '# Summer party\n\nThe party was nice. The band played until midnight, and the soup was gone before nine.' }, { name: 'empty.md', text: '' }, { name: 'title.md', text: '# Only a title' }]
    const model = careful(answer([]))
    const drafts = await draft(documents, model)
    expect(drafts).toMatchObject({ finds: [], rules: [], without: ['party.md', 'empty.md', 'title.md'], unread: [] })
    // Nothing is asked about an empty document or a title
    expect(model.asked).toHaveLength(1)
  })
  test('two documents with one name are told apart', async () => {
    const same = [{ name: 'orders.md', text: 'Orders of more than 500 euros need a signature.' }, { name: 'orders.md', text: 'Returns are refused after two weeks.' }]
    const { rules } = await draft(same, careful(answer([rule('Signature', 'Orders of more than 500 euros need a signature.'), rule('Returns', 'Returns are refused after two weeks.')])))
    expect(rules.map(({ find }) => (find.content.source as { ref: string }).ref)).toEqual(['orders.md', 'orders.md (2)'])
    expect(new Set(rules.map(({ find }) => (find.content.source as { digest: string }).digest)).size).toBe(2)
  })
})

describe('answers that cannot be read, and a break in the middle', () => {
  const paragraphs = (from: number, to: number) => Array.from({ length: to - from }, (_, index) => `Case ${from + index} is closed after ${from + index + 3} days by the clerk, and the papers of it go into the green folder.`).join('\n\n')
  /** Reads each block as a rule, as a model does that leaves nothing out. */
  const readsAll = (text: string) => answer(blocksOf(text).flatMap(({ id, text: words }) => { const found = /^Case (\d+) is closed after (\d+) days/.exec(words); return found ? [{ ...rule(`Closing of case ${found[1]}`, words, { asks: [value('days', 'Days', 'number:days')], gives: value('close', 'It is closed', 'yes_no'), rows: [row([`days more ${found[2]}`], 'yes')] }), quotes: [{ block: id, quote: words }] }] : [] }))
  const silent = () => ({ same: [], against: [], exceptions: [] })
  const all = () => modelThat((request) => (isComparison(request) ? silent() : readsAll(request.text)))

  test('an answer that is cut off is asked again in halves, and what stays unread is named', async () => {
    const documents = [{ name: 'cases.md', text: paragraphs(1, 61) }]
    // Case 7 breaks every answer that it is in
    const model = modelThat((request) => (isComparison(request) ? silent() : /\[\d+\] Case 7 /.test(request.text) ? '{"rules": [{"title": "Clos' : readsAll(request.text)))
    const drafts = await draft(documents, model)
    const missing = Array.from({ length: 60 }, (_, index) => index + 1).filter((number) => !drafts.rules.some(({ find }) => find.content.title === `Closing of case ${number}`))
    expect(missing).toContain(7)
    expect(missing.length).toBeLessThanOrEqual(4)
    expect(drafts.unread).toEqual([{ document: 'cases.md', place: expect.stringMatching(/^paragraph/) }])
  })
  test('a comparison without an answer is counted', async () => {
    const drafts = await draft([{ name: 'cases.md', text: paragraphs(1, 5) }], modelThat((request) => (isComparison(request) ? null : readsAll(request.text))))
    expect(drafts).toMatchObject({ notCompared: 1, unread: [] })
    expect(drafts.rules).toHaveLength(4)
  })

  /** 400 pages of 40 lines, with a limit on page 3 that page 390 contradicts. */
  const book = (): WrittenDocument => ({
    name: 'handbook.pdf',
    text: Array.from({ length: 400 }, (_, page) => {
      const lines = [`Handbook of the example company`, '', ...(page % 20 === 0 ? [`${page / 20 + 1} Chapter about part ${page / 20 + 1}`, ''] : [])]
      for (let index = 0; index < 6; index++) lines.push(index === 0 ? `Case ${page + 1} is closed after ${page + 4} days by the clerk, and the papers of it go into the\ngreen folder.` : `On this page there is also a story about the people of the house and what they did with\ntheir papers in the year ${1900 + index}, which is no rule and only good to know for people in part ${page}-${index}.`, '')
      if (page === 2) lines.push('Gifts of up to 30 euros can be kept by the person who got them.', '')
      if (page === 389) lines.push('Nobody keeps a gift that is worth more than 20 euros.', '')
      return [...lines, `Page ${page + 1} of 400`].join('\n')
    }).join('\f'),
  })
  const GIFTS = answer([rule('Gifts up to 30 euros', 'Gifts of up to 30 euros can be kept by the person who got them.'), rule('Gifts above 20 euros', 'Nobody keeps a gift that is worth more than 20 euros.')])
  const reader = (request: { text: string }) => { const said = readsAll(request.text); return { ...said, rules: [...said.rules, ...placed(GIFTS, request.text).rules] } }
  const compares = (request: Parameters<typeof numberOf>[0]) => { const [one, two] = [numberOf(request, 'Gifts of up to 30 euros'), numberOf(request, 'Nobody keeps a gift')]; return { ...silent(), against: one > 0 && two > 0 ? [{ rules: [one, two], about: 'the value of a gift' }] : [] } }

  test('more than 1,000 questions are refused before the first one, and the comparisons count too', async () => {
    const pages = (many: number) => [{ name: 'all.txt', text: Array.from({ length: many * 18 }, (_, index) => `Form ${index} is signed by the manager of the shop, and then it goes to the archive for ten years.`).join('\n\n') }]
    const model = careful(answer([]))
    expect(estimateDocuments(pages(900), null).modelQuestions).toBeLessThanOrEqual(1_000)
    expect(() => estimateDocuments(pages(1_200), null)).toThrow(/^These documents would need 1\d\d\d questions to the model, and 1000 are possible at once\./)
    await expect(draft(pages(1_200), model)).rejects.toBeInstanceOf(TooMuchText)
    await Bun.sleep(0)
    expect(model.asked).toEqual([])
  })
  test('400 pages that break in the middle go on where they were, and nothing is asked twice', async () => {
    const documents = [book()]
    const estimate = estimateDocuments(documents, null)
    let saved: string | null = null
    const failing = modelThat((request, number) => { if (number === 13) throw new Error('The line is dead'); return reader(request) })
    await expect(draft(documents, failing, { save: (progress) => { saved = JSON.stringify(progress) }, atOnce: 3 })).rejects.toThrow('The line is dead')
    await Bun.sleep(0)
    while (failing.asked.length < 14) await Bun.sleep(1)
    await Bun.sleep(5)
    // The two others that were on their way ended, and no new one began
    expect(failing.asked.length).toBeLessThanOrEqual(16)
    const before = JSON.parse(saved!) as DocumentProgress
    expect(before.usage.questions).toBeGreaterThanOrEqual(13)
    const seen = new Set(failing.asked.map(({ text }) => text))

    const second = modelThat((request) => (isComparison(request) ? compares(request) : reader(request)))
    const steps: string[] = []
    const drafts = await draft(documents, second, { progress: before, report: (step, done, of) => { steps.push(`${step} ${done}/${of}`) } })
    const askedTwice = second.asked.filter(({ text }) => seen.has(text))
    expect(askedTwice.length).toBeLessThanOrEqual(1)
    expect(drafts.rules).toHaveLength(402)
    expect(drafts.unread).toEqual([])
    checkAll({ ...drafts, finds: drafts.finds.slice(0, 5) }, documents)
    // Far apart, and still compared
    expect(drafts.rules.filter((one) => codes(one).includes('contradiction')).map(({ find }) => [find.content.title, (find.content.source as { place: string }).place])).toEqual([['Gifts up to 30 euros', 'page 3'], ['Gifts above 20 euros', 'page 390']])
    expect(steps.at(-1)).toMatch(/^compare (\d+)\/\1$/)
    expect(drafts.usage.questions).toBeLessThanOrEqual(estimate.modelQuestions * 1.2)
    expect(drafts.usage.input).toBeLessThanOrEqual(estimate.inputTokens * 1.2)

    // The same call again asks nothing at all, and gives the same drafts
    const third = modelThat(() => { throw new Error('asked again') })
    expect((await draft(documents, third, { progress: JSON.parse(JSON.stringify(before)) as DocumentProgress })).finds).toEqual(drafts.finds)
  }, 60_000)

  test('a finished run costs nothing the second time', async () => {
    const documents = [{ name: 'cases.md', text: paragraphs(1, 40) }]
    const progress = emptyDocumentProgress()
    const first = await draft(documents, all(), { progress })
    const second = all()
    const again = await draft(documents, second, { progress: JSON.parse(JSON.stringify(progress)) as DocumentProgress })
    expect(second.asked).toEqual([])
    expect(again.finds).toEqual(first.finds)
    // One word more, and only its piece is asked again
    const changed = all()
    await draft([{ name: 'cases.md', text: `${paragraphs(1, 40)}\n\nCase 99 is closed after 9 days.` }], changed, { progress: JSON.parse(JSON.stringify(progress)) as DocumentProgress })
    expect(changed.asked.length).toBeGreaterThan(0)
  })
  test('a stop is obeyed before the next question', async () => {
    const stop = new AbortController()
    const model = modelThat((request) => { stop.abort(new Error('stopped')); return readsAll(request.text) })
    await expect(draft([book()], model, { signal: stop.signal, atOnce: 1 })).rejects.toThrow('stopped')
    await Bun.sleep(20)
    expect(model.asked).toHaveLength(1)
  })
  test('too many pages are refused before a question is asked', async () => {
    const model = all()
    const huge = { name: 'all.txt', text: Array.from({ length: 101_000 }, (_, index) => `Line ${index} of a very long text that somebody gave by mistake, and it goes on and on and on.`).join('\n\n') }
    await expect(draft([huge], model)).rejects.toThrow('Give fewer of them.')
    expect(model.asked).toEqual([])
  })
})

describe('what it will cost', () => {
  test('is never less than what the run needs', async () => {
    for (const [file, said] of [['refunds.txt', REFUNDS], ['purchase-approval.md', PURCHASES], ['data-deletion.md', DELETIONS]] as const) {
      const estimate = estimateDocuments([read(file)], { currency: 'EUR', input: '3', output: '15' })
      const { usage } = await draft([read(file)], careful(said))
      expect(estimate.modelQuestions).toBe(usage.questions)
      expect(estimate.inputTokens).toBeGreaterThanOrEqual(usage.input)
      expect(estimate.cost).not.toBeNull()
    }
  })
  test('nothing to read costs nothing', () => {
    expect(estimateDocuments([{ name: 'empty.md', text: '' }], null)).toEqual({ documents: 1, pages: 0, modelQuestions: 0, inputTokens: 0, outputTokens: 0, cost: null })
  })
})
