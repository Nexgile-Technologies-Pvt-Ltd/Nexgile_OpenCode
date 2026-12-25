/** The command `draft-map --document`: from the text of a procedure to a file with the map, with a made-up vendor of models. */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, spyOn, test } from 'bun:test'
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, truncateSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { answer, DELETIONS, read, REFUNDS, rule } from '@nexgile/agent-ontology/bench'
import type { BusinessMap } from '@nexgile/agent-ontology/entry'
import { startVendors, type MadeUpVendors } from '@nexgile/agent-runtime/testing'
import { main } from '../main.ts'

let vendors: MadeUpVendors
let folder: string
let out: string
beforeAll(async () => { vendors = await startVendors() })
afterAll(async () => { await vendors.close() })
beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), 'draft-map-document-'))
  out = join(folder, 'map.json')
  vendors.reset()
})
afterEach(() => { rmSync(folder, { recursive: true, force: true }) })

async function draft(...args: string[]) {
  const [said, err]: [string[], string[]] = [[], []]
  const code = await main(['draft-map', ...args], { out: (text) => said.push(text), err: (text) => err.push(text) }, { MODEL_KEY: 'made-up-key-of-a-model' })
  return { code, said, err: err.join('\n') }
}
const map = (): BusinessMap => JSON.parse(readFileSync(out, 'utf8'))
const written = (name: string, text: string | Uint8Array): string => { const path = join(folder, name); writeFileSync(path, text); return path }
const procedure = (name: string): string => written(name, read(name).text)
const settings = (more = 'prices: { input: "3", output: "15", cacheRead: "0.3", cacheWrite: "3.75" }') => ['--models', written('models.yaml', `models:\n  connections:\n    own:\n      kind: openai-compatible\n      address: ${vendors.address}/v1\n      key: { env: MODEL_KEY }\n  areas:\n    finance:\n      main: { connection: own, model: made-up-1, ${more} }\n`), '--area', 'finance']
const says = (answer: unknown) => ({ kind: 'text' as const, text: [typeof answer === 'string' ? answer : JSON.stringify(answer)] })
const NOTHING_COMPARED = { same: [], against: [], exceptions: [] }

test('without a model, it says how long the documents are and what stands beside the text', async () => {
  const { code, said, err } = await draft('--document', procedure('refunds.txt'), '--document', procedure('data-deletion.md'))
  expect([code, err]).toEqual([0, ''])
  expect(said[0]).toMatch(/^refunds\.txt: 4 pages, \d+ paragraphs$/)
  expect(said[1]).toMatch(/^data-deletion\.md: about 3 pages, \d+ paragraphs, with 2 open changes, 2 struck places, 1 comment$/)
  expect(said[2]).toBe('A model has to read them: say --models, --area and --out.')
  expect(vendors.seen).toEqual([])
})

test('it says what it would cost, and sends nothing before --yes', async () => {
  const { code, said } = await draft('--document', procedure('refunds.txt'), ...settings(), '--out', out)
  expect(code).toBe(0)
  expect(said).toContainEqual(expect.stringMatching(/^The model "made-up-1" would get 2 questions: about [\d,]+ tokens in and [\d,]+ out, about 0\.\d\d USD\.$/))
  expect(said.at(-1)).toBe('Nothing was sent. Add --yes to start.')
  expect(vendors.seen).toEqual([])
  expect(existsSync(out)).toBe(false)
})

test('with --yes, each sentence stands beside its rule, and the map holds drafts only', async () => {
  vendors.plan(says({ ...REFUNDS, approved: true }), says({ ...NOTHING_COMPARED, against: [{ rules: [4, 15], about: 'from which amount the head of finance approves' }] }))
  const { code, said, err } = await draft('--document', procedure('refunds.txt'), ...settings(), '--out', out, '--yes')
  expect([code, err]).toEqual([0, ''])
  expect(vendors.seen).toHaveLength(2)
  expect(said).toContain('Reading the documents: 0 of 1')
  expect(said).toContain('Comparing the rules: 0 of 1')
  expect(said).toContain('Found: 16 rules. 12 can be computed, and 4 are decided by a person.')
  expect(said).toContain('Objects: 1 new, 0 changed, 0 as before, 0 proposed beside what a person wrote, 0 stay removed.')
  expect(said.filter((line) => line.startsWith('Thrown away'))).toEqual([])
  const at = said.indexOf('- Who approves a refund (refunds.txt, page 2)')
  expect(said.slice(at + 1, at + 7)).toEqual([
    '    “Clerks in customer service decide about refunds of up to 100 euros on their own.”',
    '    “A refund of more than 100 euros needs the approval of the team lead.”',
    '    “A refund of more than 2,500 euros needs the approval of the head of finance.”',
    '    = amount at most 100.00 → approved_by = Clerks',
    '    = amount more than 100.00 and at most 2500.00 → approved_by = team lead',
    '    = amount more than 2500.00 → approved_by = head of finance',
  ])
  expect(said).toContain('Rules: 16 new, 0 changed, 0 as before, 0 proposed beside what a person wrote, 0 stay removed.')
  expect(said.find((line) => line.startsWith('- [high] who-approves-a-refund: Another sentence contradicts this one'))).toContain('5,000 euros')
  expect(said).toContainEqual(expect.stringMatching(/^The model "made-up-1-\d+" answered 2 questions with [\d,]+ tokens in and [\d,]+ out, about \d\.\d\d USD\.$/))
  const risks = said.flatMap((line) => /^- \[(high|middle|low)\]/.exec(line)?.[1] ?? [])
  expect(risks).toEqual([...risks].sort((one, two) => ['high', 'middle', 'low'].indexOf(one) - ['high', 'middle', 'low'].indexOf(two)))
  expect(new Set(risks).size).toBeGreaterThan(1)
  expect(map().entries.map(({ state }) => state)).toEqual(Array.from({ length: 17 }, () => 'draft'))
  expect(map().entries.find(({ content }) => content.id === 'who-approves-a-refund')!.content.source).toHaveLength(3)
  expect(existsSync(`${out}.reading`)).toBe(false)
  if (process.platform !== 'win32') expect(statSync(out).mode & 0o777).toBe(0o600)

  // The same text again: nothing is new, and the map is as before
  const first = readFileSync(out, 'utf8')
  vendors.plan(says(REFUNDS), says({ ...NOTHING_COMPARED, against: [{ rules: [4, 15], about: 'from which amount the head of finance approves' }] }))
  expect((await draft('--document', procedure('refunds.txt'), ...settings(), '--out', out, '--yes')).said).toContain('Rules: 0 new, 0 changed, 16 as before, 0 proposed beside what a person wrote, 0 stay removed.')
  expect(readFileSync(out, 'utf8')).toBe(first)
})

test('what no rule holds is said: struck words, open changes, invented sentences, places that nobody read', async () => {
  const invented = { ...DELETIONS, rules: [...DELETIONS.rules, { title: 'Made up', quotes: [{ block: 1, quote: 'All data is deleted after ninety days.' }], asks: [], gives: null, rows: [], otherwise: null, decides: null, from: null, until: null, unclear: [] }] }
  vendors.plan(says(invented), says('I cannot compare these.'), says('Still no.'))
  const { code, said } = await draft('--document', procedure('data-deletion.md'), ...settings(), '--out', out, '--yes')
  expect(code).toBe(0)
  expect(said).toContainEqual(expect.stringMatching(/^Beside the rules, data-deletion\.md, .*: an open change: “Warnings are taken out of the file after two years\.” was taken out$/))
  expect(said).toContainEqual(expect.stringMatching(/^Beside the rules, .*: struck words: Data of customers abroad is deleted after five years\.$/))
  expect(said).toContainEqual(expect.stringMatching(/^Thrown away: 1 draft with a sentence that is not in the document/))
  expect(said).toContain('1 comparison of the rules got no answer, so a contradiction can be missing.')
  expect(readFileSync(out, 'utf8')).not.toContain('ninety days')
})

test('a break in the middle costs only the open question, and the kept words are for their owner only', async () => {
  const args = ['--document', procedure('refunds.txt'), ...settings(), '--out', out, '--yes']
  vendors.plan(says(REFUNDS), { kind: 'error', status: 401, message: 'wrong key made-up-key-of-a-model' })
  const broken = await draft(...args)
  expect(broken.code).toBe(1)
  expect(broken.err).toContain(`What was read so far is in ${out}.reading. The same command goes on from there.`)
  expect(broken.err).toContain('(not_allowed)')
  expect(broken.err).not.toContain('made-up-key-of-a-model')
  if (process.platform !== 'win32') expect(statSync(`${out}.reading`).mode & 0o777).toBe(0o600)
  vendors.reset()
  vendors.plan(says(NOTHING_COMPARED))
  const again = await draft(...args)
  expect([again.code, vendors.seen.length]).toEqual([0, 1])
  expect(again.said).toContainEqual(expect.stringMatching(/^Going on from what was read at/))
  expect(map().entries).toHaveLength(17)
  expect(existsSync(`${out}.reading`)).toBe(false)
})

test('what was kept is used for the same documents and the same model only, and for a day', async () => {
  const kept = `${out}.reading`
  const args = ['--document', procedure('refunds.txt'), ...settings(), '--out', out, '--yes']
  vendors.plan(says(REFUNDS), { kind: 'error', status: 401, message: 'no' })
  await draft(...args)
  const file = JSON.parse(readFileSync(kept, 'utf8'))
  expect(file.about).toEqual({ documents: ['refunds.txt'], model: 'made-up-1' })
  const asked = async (change: object) => {
    writeFileSync(kept, JSON.stringify({ ...file, ...change }))
    vendors.reset()
    vendors.plan({ kind: 'error', status: 401, message: 'no' })
    const { said } = await draft(...args)
    return [said.some((line) => line.startsWith('Going on from')), (JSON.stringify(vendors.seen).match(/Which of these rules|compare/gi) ?? []).length > 0]
  }
  // Going on: the next question is the comparison. From the start: it is the document
  const from = async (change: object) => (await asked(change))[0]
  expect(await from({})).toBe(true)
  expect(await from({ at: new Date(Date.now() - 23 * 3_600_000).toISOString() })).toBe(true)
  expect(await from({ at: new Date(Date.now() - 25 * 3_600_000).toISOString() })).toBe(false)
  expect(await from({ at: new Date(Date.now() + 3_600_000).toISOString() })).toBe(false)
  expect(await from({ about: { ...file.about, model: 'another' } })).toBe(false)
  expect(await from({ about: { ...file.about, documents: ['other.txt'] } })).toBe(false)
  expect(await from({ progress: { ...file.progress, version: 0 } })).toBe(false)
})

test('while it runs, the answers are kept every few seconds, for a program that is killed', async () => {
  vendors.plan(says(REFUNDS), says(NOTHING_COMPARED))
  const now = Date.now
  let later = 0
  // Each look at the clock is six seconds after the one before
  const clock = spyOn(Date, 'now').mockImplementation(() => now() + 6_000 * later++)
  const kept: boolean[] = []
  try {
    const out_ = (text: string) => { if (text.startsWith('Comparing the rules')) kept.push(existsSync(`${out}.reading`)) }
    expect(await main(['draft-map', '--document', procedure('refunds.txt'), ...settings(), '--out', out, '--yes'], { out: out_, err: () => {} }, { MODEL_KEY: 'made-up-key-of-a-model' })).toBe(0)
  } finally {
    clock.mockRestore()
  }
  expect(kept[0]).toBe(true)
})

test('of many rules, points and comments the first twenty are shown, and the others are counted', async () => {
  const sentences = Array.from({ length: 25 }, (_, index) => `Form ${index + 1} is signed by the manager of shop ${index + 1}.`)
  const text = `${sentences.join('\n\n')}\n\n# Other things\n\n${sentences.map((_, index) => `Shop ${index + 1} has a red door. [Comment ${index + 1}: colour ${index + 1}?]`).join('\n\n')}`
  vendors.plan(says({ ...answer(sentences.map((sentence, index) => rule(`Form ${index + 1}`, sentence))), rules: sentences.map((quote, index) => ({ title: `Form ${index + 1}`, quotes: [{ block: index + 1, quote }], asks: [], gives: null, rows: [], otherwise: null, decides: null, from: null, until: null, unclear: [] })) }), says(NOTHING_COMPARED))
  const { said } = await draft('--document', written('forms.md', text), ...settings(), '--out', out, '--yes')
  expect(said).toContain('Found: 25 rules. 0 can be computed, and 25 are decided by a person.')
  expect(said).toContain('- and 5 more. All of them are in the map.')
  expect(said).toContain('- and 6 more. Each stands beside its entry in the map, as "open".')
  expect(said).toContain('And 5 more of these.')
  expect(said.filter((line) => line.startsWith('Beside the rules, '))).toHaveLength(20)
  expect(map().entries).toHaveLength(25)
})

test('two versions of one text, and a document that the model could not read', async () => {
  vendors.plan(says('I cannot do this.'), says('Still no.'), says({ rules: [], objects: [], roles: [], dates: [] }))
  const { said } = await draft('--document', procedure('suppliers-2025.md'), '--document', procedure('suppliers-2026.md'), '--document', join(folder, 'suppliers-2026.md'), ...settings(), '--out', out, '--yes')
  expect(said).toContainEqual(expect.stringMatching(/^"suppliers-2025\.md" and "suppliers-2026\.md" are two versions of one text: \d+% of their paragraphs are the same\./))
  expect(said).toContainEqual(expect.stringMatching(/^Not read, because the model gave no answer that can be used: suppliers-202[56]\.md, .*\. Read these places yourself\.$/))
  // The path that was written twice is one document
  expect(said.filter((line) => /^suppliers-2026\.md.*paragraphs/.test(line))).toHaveLength(1)
})

test('a document without a rule is named, and an empty one costs nothing', async () => {
  vendors.plan(says({ rules: [], objects: [], roles: [], dates: [] }))
  const { code, said } = await draft('--document', written('party.md', 'The party was nice, and the soup was gone before nine.'), ...settings(), '--out', out, '--yes')
  expect([code, map().entries.length]).toEqual([0, 0])
  expect(said).toContain('No rule was found in: party.md.')
  vendors.reset()
  expect((await draft('--document', written('empty.md', ''), ...settings(), '--out', join(folder, 'other.json'), '--yes')).said.at(-1)).toBe('There is no sentence in them, so nothing is asked and nothing is written.')
  expect(vendors.seen).toEqual([])
  expect(existsSync(join(folder, 'other.json'))).toBe(false)
})

describe('a wrong call says what is wrong, and nothing is sent', () => {
  const wrong = async (...args: string[]) => { const { code, err } = await draft(...args); expect(vendors.seen).toEqual([]); return [code, err] }
  test('files that are no text', async () => {
    expect(await wrong('--document', written('a.pdf', '%PDF-1.7 something'))).toEqual([2, `${join(folder, 'a.pdf')} is a PDF. This command reads text: convert it first, as docs/agents/drafts-from-documents.md describes.`])
    expect((await wrong('--document', written('a.docx', 'PK\u0003\u0004rest')))[1]).toContain('is a Word file or an archive.')
    expect((await wrong('--document', written('a.doc', new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0xa1]))))[1]).toContain('is a Word file or an archive.')
    const large = written('large.txt', 'a')
    truncateSync(large, 20_000_001)
    expect((await wrong('--document', large))[1]).toStartWith(`${large} is larger than 20 MB.`)
    // About 1,700 pages: too much for one time, and it is said before anything is sent
    const long = written('long.txt', Array.from({ length: 25_000 }, (_, index) => `Form ${index} is signed by the manager of shop ${index}, and then it goes to the archive of the region for ten years and a day.`).join('\n\n'))
    expect(await wrong('--document', long, ...settings(), '--out', out)).toEqual([2, expect.stringMatching(/^These documents would need \d+ questions to the model, and 1000 are possible at once\. Give fewer of them\.$/)])
    expect((await wrong('--document', written('a.txt', new Uint8Array([0x47, 0x72, 0xfc, 0xdf, 0x65]))))[1]).toEndWith('is no text in UTF-8. Save it as UTF-8 first.')
    expect((await wrong('--document', written('b.txt', 'a\u0000b')))[1]).toEndWith('is no text.')
    expect((await wrong('--document', join(folder, 'none.txt')))[1]).toEndWith('cannot be read (ENOENT).')
    expect((await wrong('--document', folder))[1]).toEndWith('cannot be read (EISDIR).')
  })
  test('options that do not fit together', async () => {
    const file = procedure('refunds.txt')
    expect((await wrong('--document', file, '--models', 'x'))[1]).toStartWith('--models and --area belong together')
    expect(await wrong('--document', file, ...settings())).toEqual([2, 'Say where to write the map: --out <file>'])
    expect((await wrong('--document', 'https://example.test/a.txt'))[1]).toStartWith('Nothing is loaded from the network here.')
    expect((await wrong('--document', ''))[1]).toStartWith('Or, for written procedures')
    expect((await wrong('--document', file, '--tables', 'x'))[1]).toStartWith('Or, for written procedures')
    expect((await wrong('--document', file, '--models', settings()[1]!, '--area', 'sales', '--out', out))[1]).toEndWith('names no model "main" for the area "sales".')
  })
  test('mistakes in the file with the models', async () => {
    const file = procedure('refunds.txt')
    const using = (text: string) => wrong('--document', file, '--models', written('wrong.yaml', text), '--area', 'finance', '--out', out)
    const own = settings()[1]!
    expect(await using('models: 5')).toEqual([2, expect.stringMatching(/wrong\.yaml:\n- /)])
    expect(await using(`${readFileSync(own, 'utf8')}network:\n  proxy: 7\n`)).toEqual([2, expect.stringMatching(/wrong\.yaml:\n- network\./)])
    expect((await using('a: [b'))[1]).toEndWith('wrong.yaml cannot be read: it is not YAML.')
    expect((await draft('--document', file, ...settings('knownAs: nobody-knows-it'), '--out', out)).said).toContainEqual(expect.stringMatching(/ out\. Nobody set a price for it\.$/))
  })
  test('a file that is no map is not overwritten', async () => {
    writeFileSync(out, 'my notes')
    expect((await wrong('--document', procedure('refunds.txt'), ...settings(), '--out', out, '--yes'))[1]).toEndWith('Name another file with --out.')
    expect(readFileSync(out, 'utf8')).toBe('my notes')
  })
})

/** The program of the measured run itself, with the made-up vendor in the place of a real model. */
describe('the measured run with one command', () => {
  const measure = async (...args: string[]) => {
    const child = Bun.spawn([process.execPath, 'run', join(import.meta.dir, '../../scripts/measure-documents.ts'), ...args], { env: { ...process.env, MODEL_KEY: 'made-up-key-of-a-model' }, stdout: 'pipe', stderr: 'pipe' })
    const [said, err, code] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited])
    return { code, said, err: err.trim() }
  }
  test('it says the cost first, then measures, keeps the answers, and says by its exit code whether the targets are met', async () => {
    const args = [...settings(), '--only', 'refunds', '--out', join(folder, 'run')]
    const first = await measure(...args)
    expect([first.code, first.err]).toEqual([0, ''])
    expect(first.said).toMatch(/would get 2 questions: .*\nNothing was sent\. Add --yes to start\.\n$/)
    expect(vendors.seen).toEqual([])

    vendors.plan(says(REFUNDS), says({ ...NOTHING_COMPARED, against: [{ rules: [4, 15], about: 'from which amount' }] }))
    const second = await measure(...args, '--yes')
    expect([second.code, second.err]).toEqual([0, ''])
    const report = readFileSync(join(folder, 'run', 'report.md'), 'utf8')
    expect(report).toMatch(/^Measured on \d{4}-\d\d-\d\d with made-up-1-20260930, questions from-documents\/1: 2 questions, .* USD, \d+ seconds\.\n/)
    expect(report).toContain('| Right rules that were found | 14 of 14 (100.0%) | at least 85% | yes |')
    expect(second.said).toContain(report.trim())
    expect(second.said).toMatch(/^refunds: 14 of 14 rules, 0 wrong, \d+ seconds$/m)
    expect(JSON.parse(readFileSync(join(folder, 'run', 'drafts.json'), 'utf8'))).toMatchObject([{ name: 'refunds', count: { rules: { found: 14 } } }])

    // The answers are kept: again without a question. And with nothing found, the exit code is 1
    vendors.reset()
    expect((await measure(...args, '--yes')).code).toBe(0)
    expect(vendors.seen).toEqual([])
    vendors.plan(says({ rules: [], objects: [], roles: [], dates: [] }))
    expect((await measure(...settings(), '--only', 'refunds', '--out', join(folder, 'other'), '--yes')).code).toBe(1)
  }, 60_000)
  test('a wrong call and a model that refuses', async () => {
    expect(await measure()).toEqual({ code: 2, said: '', err: 'Usage: measure-documents.ts --models <file> --area <id> [--only <procedure>,...] [--out <folder>] [--yes]' })
    expect((await measure('--models', 'x')).err).toStartWith('--models and --area belong together')
    expect((await measure(...settings(), '--only', 'party')).err).toStartWith('There is no procedure "party". These are: access-rights, ')
    vendors.plan({ kind: 'error', status: 401, message: 'no' })
    const refused = await measure(...settings(), '--only', 'refunds', '--out', join(folder, 'run'), '--yes')
    expect([refused.code, refused.err]).toEqual([1, expect.stringContaining('(not_allowed). What was answered is kept')])
  }, 60_000)
})
