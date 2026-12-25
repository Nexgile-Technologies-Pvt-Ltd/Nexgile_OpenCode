/** A document that changed, seen from the rules that rest on its sentences. */
import { describe, expect, test } from 'bun:test'
import { textDigest } from '../../entry/canonical.ts'
import { QuoteBook, readDocument } from '../../from-documents/index.ts'
import { changesFor, documentEvidence, needsOf, type DocumentNeed, type DocumentNow } from '../index.ts'
import { needsFor, packageOf, say } from './entries.ts'

const POLICY = `# Refunds

Only paid invoices can be refunded. The money goes back to the account that it came from.

Refunds above 500 euros need a second person. This is somebody from finance.

| Country | Days |
| --- | --- |
| Germany | 14 |
| France | 30 |
`
const now = async (text: string): Promise<DocumentNow> => ({ book: new QuoteBook(readDocument({ name: 'policy.md', text })), digest: await textDigest(text) })
const rule = (quote: string | undefined, digest?: string) => needsFor({ rules: { r: { source: { kind: 'document', ref: 'policy.md', ...(quote === undefined ? {} : { quote }), ...(digest === undefined ? {} : { digest }) } } } })[0] as DocumentNeed
const SECOND = 'Refunds above 500 euros need a second person.'

async function told(need: DocumentNeed, before: string | null, after: string | null): Promise<string[]> {
  const facts = before === null ? null : documentEvidence(need, await now(before)).facts
  return say(changesFor(facts, documentEvidence(need, after === null ? null : await now(after))))
}

describe('no effect', () => {
  test('nothing changed, another paragraph changed, or the lines break at other places', async () => {
    expect(await told(rule(SECOND), POLICY, POLICY)).toEqual([])
    expect(await told(rule(SECOND), POLICY, POLICY.replace('Only paid', 'Only open').concat('\n\nA new paragraph.\n'))).toEqual([])
    expect(await told(rule(SECOND), POLICY, POLICY.replace('need a second', 'need\na  second').replace('# Refunds', '# Refunds in 2028'))).toEqual([])
  })
  test('the sentence is copied with other quotation marks or without the mark of a list', async () => {
    expect(await told(rule('* “Only paid invoices” can be refunded.'), 'x', 'Some words before it.\n\n- "Only paid invoices" can be refunded.')).toEqual([])
  })
})

describe('broken', () => {
  test('the sentence is another one: the owner reads the nearest one that is there now', async () => {
    expect(await told(rule(SECOND), POLICY, POLICY.replace('above 500', 'above 400'))).toEqual(['broken: The sentence “Refunds above 500 euros need a second person.” in "policy.md" is gone. Perhaps it is this one now: “Refunds above 400 euros need a second person.”'])
  })
  test('the sentence is gone, and nothing is like it', async () => {
    expect(await told(rule(SECOND), POLICY, POLICY.replace(SECOND, 'Ask your manager.'))).toEqual(['broken: The sentence “Refunds above 500 euros need a second person.” in "policy.md" is gone.'])
  })
  test('the nearest of several sentences is named, one that only has all the words among many others is not, and a long one is cut', async () => {
    const near = 'Refunds above 400 euros need a second person.'
    expect(await told(rule(SECOND), POLICY, POLICY.replace(SECOND, `Refunds above 300 euros need some other person. ${near} Refunds under 500 euros need no person.`))).toEqual([expect.stringContaining(`“${near}”`)])
    const long = `Whoever reads this has to know that ${'nobody here has ever thought about it, and that '.repeat(3)}refunds above 500 euros need a second person if the shop, its owner, its bank and its lawyer agree`
    expect(await told(rule(SECOND), POLICY, long)).toEqual([expect.stringMatching(/ is gone\.$/)])
    const words = Array.from({ length: 90 }, (_, index) => `word${index}`).join(' ')
    const [line] = await told(rule(`${words} old.`), `${words} old.`, `${words} new.`)
    expect(line).toMatch(/^broken: The sentence “word0 .{250,300}…” in "policy\.md" is gone\. Perhaps it is this one now: “word0 .{250,300}…”$/)
  })
  test('a row of a table is one part, also with a point in it', async () => {
    const row = (days: string) => `| Shop | Days |\n| --- | --- |\n| Dr. Smith and Dr. Jones in the city | ${days} |`
    expect(await told(rule('| Dr. Smith and Dr. Jones in the city | 14 |'), row('14'), row('21'))).toEqual([expect.stringContaining('“| Dr. Smith and Dr. Jones in the city | 21 |”')])
  })
  test('a row of a table has another number', async () => {
    expect(await told(rule('| Germany | 14 |'), POLICY, POLICY.replace('| 14 |', '| 21 |'))).toEqual([expect.stringMatching(/^broken: The sentence “\| Germany \| 14 \|” in "policy\.md" is gone\. Perhaps it is this one now: “\| Germany \| 21 \|”$/)])
  })
  test('the first look finds another text than the one that the entry was made from', async () => {
    const after = POLICY.replace('above 500', 'above 400')
    expect(await told(rule(SECOND, await textDigest(POLICY)), null, after)).toEqual([expect.stringMatching(/^broken: .+ is gone\. Perhaps/)])
    // the same text as then, so the sentence never stood in it
    expect(await told(rule(SECOND, await textDigest(after)), null, after)).toEqual([expect.stringMatching(/^maybe: .+ is not there\. Perhaps/)])
    // without a digest nobody knows whether the sentence ever stood in this file
    expect(await told(rule(SECOND), null, after)).toEqual([expect.stringMatching(/^maybe: .+ is not there\. Perhaps/)])
  })
  test('the document is gone, marked for a second look', async () => {
    expect(documentEvidence(rule(SECOND), null)).toEqual({ facts: {}, missing: [{ place: 'policy.md', what: 'the document "policy.md"', isWhole: true }], wrong: [] })
    expect(await told(rule(SECOND), POLICY, null)).toEqual(['broken: The document "policy.md" is gone.'])
  })
})

describe('maybe', () => {
  test('the words around the sentence are others: they can say when it does not hold', async () => {
    expect(await told(rule(SECOND), POLICY, POLICY.replace('This is somebody from finance.', 'This does not hold for gift cards.'))).toEqual([
      'maybe: The text around the sentence “Refunds above 500 euros need a second person.” in "policy.md" is another one. Now: "Refunds above 500 euros need a second person. This does not hold for gift cards.". Before: "Refunds above 500 euros need a second person. This is somebody from finance.".',
    ])
  })
  test('an entry without a sentence rests on the whole text', async () => {
    const [before, after] = [POLICY, POLICY.replace('14', '21')]
    expect(await told(rule(undefined), before, after)).toEqual(['maybe: The document "policy.md" has another text now.'])
    expect(await told(rule(undefined), before, before.replaceAll('\n\n', '\n\n\n'))).toEqual([])
    expect(await told(rule(undefined, await textDigest(before)), null, before)).toEqual([])
    expect(await told(rule(undefined, await textDigest(before)), null, after)).toEqual(['maybe: The document "policy.md" has another text than the one that the entry was made from, and the entry names no sentence of it.'])
    // once it is seen, the difference to the first text is told only while nobody has said that it is right
    expect(await told(rule('500'), before, after)).toEqual(['maybe: The document "policy.md" has another text now.'])
  })
})

test('several sentences of one document are one need, and each is looked for', async () => {
  const [entry] = needsOf(packageOf({ rules: { r: { source: [{ kind: 'document', ref: 'policy.md', quote: SECOND }, { kind: 'document', ref: 'policy.md', quote: 'Only paid invoices can be refunded.', place: 'line 3' }, { kind: 'document', ref: 'other.md', quote: SECOND }] } } }))
  expect(entry!.needs.map(({ ref }) => ref)).toEqual(['policy.md', 'other.md'])
  expect(await told(entry!.needs[0] as DocumentNeed, POLICY, POLICY.replace('Only paid', 'Open and paid').replace('500', '600'))).toHaveLength(2)
})

test('a long paragraph is kept short, and a change at its end is noticed all the same', async () => {
  const long = (end: string) => `${SECOND} ${'And so on for a while. '.repeat(100)}${end}`
  const { facts } = documentEvidence(rule(SECOND), await now(long('Yes.')))
  expect(JSON.stringify(facts).length).toBeLessThan(700)
  expect(await told(rule(SECOND), long('Yes.'), long('No.'))).toHaveLength(1)
})
