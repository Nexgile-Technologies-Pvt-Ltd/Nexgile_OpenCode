/**
 * LNG-4: **Reverse engineering** on code whose names or comments are not in English, with a scripted model
 * (`small-shops.ts`): the same shop in English, with German names and with Japanese comments, scored by one list of
 * rules; the German names become terms with their name in the code, an abbreviation that nothing explains becomes one
 * question, and an English question finds the German code once the terms are agreed.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { cpSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { CodebaseIndex } from '@nexgile/shared/codebase-index'
import { BUILTIN_SKILLS } from '@nexgile/spec-model/skills/builtin'
import { GERMAN_SHOP_NAMES, germanShopNamesProblem, SMALL_SHOP_RULES, smallShopRules, smallShopRulesProblem } from '@nexgile/spec-model/skills/code-in-other-languages'
import { withCodeNames, type Term } from '@nexgile/spec-model/terms'
import { CUSTOMER_NUMBER, FIXTURES, SHOP_RULES } from '../../../../packages/shared/src/codebase-index/__tests__/shops.ts'
import { repositoryFileText } from './fixtures.ts'
import { refusedCalls, scriptedSkillModel, skillRunAnswers, startSkillChat, type SkillCardAnswers, type SkillChat, type SkillModelCall, type SkillModelStep, type SkillModelView, type SkillScriptStep } from './harness.ts'
import { evidenceFor, featureMarkdown, type ReFeature } from './reverse-engineering.ts'
import { GERMAN_NAMES, SMALL_SHOP_RUNS, SURCHARGE_FEATURE } from './small-shops.ts'

const [english, german, japanese] = SMALL_SHOP_RUNS as [(typeof SMALL_SHOP_RUNS)[number], (typeof SMALL_SHOP_RUNS)[number], (typeof SMALL_SHOP_RUNS)[number]]
type Shop = typeof english
const skill = BUILTIN_SKILLS.find((s) => s.name === 'reverse-engineering')!

const call = (name: string, args: Record<string, unknown>): SkillModelCall => ({ name, arguments: args })
const SPKZ_QUESTION = 'What does `SPKZ` stand for? An order of a customer whose `SPKZ` is `J` has no surcharge (`batch/ZUSCHLAG.cbl`, line 22).'
const treeQuestion = { question: 'Is this the feature tree to write?', options: ['Yes, write the documents', 'Change it'], recommended: 0, other: true }

const proposalsOf = (shop: Shop, features: readonly ReFeature[]) =>
  features.flatMap((f) => [
    call('propose_document', { type: 'feature', title: f.title, name: f.name, ...(f.parent ? { parent: f.parent } : {}), markdown: featureMarkdown(f), evidence: evidenceFor(shop.fixture, f), summary: `What ${f.title} does, from its code` }),
    call('propose_document', { type: 'system_design', title: `${f.title} design`, name: `${f.name}-design`, scope: 'module', markdown: `The design of the feature document ${f.title}.\n\n## Components\n\n${f.files.map((x) => `- #[[file:${x}]]`).join('\n')}\n`, summary: `How ${f.title} is built` }),
  ])

/** The names that the list of the project does not have yet, as the skill proposes them. */
const termsOf = (view: SkillModelView, names = GERMAN_NAMES) => {
  const listed = (view.calls.find((c) => c.name === 'list_terms' && c.accepted)?.result as { terms: Array<{ term: string }> }).terms.map((t) => t.term)
  return names.filter((n) => !listed.includes(n.term)).map((n) => ({ term: n.term, meaning: n.meaning, language: 'en', codeName: n.codeName, allowed: [n.word] }))
}

interface Wrong {
  /** What the run writes in place of `shop.features`. */
  features?: readonly ReFeature[]
  terms?: (view: SkillModelView) => Array<Record<string, unknown>>
  /** The questions of the tree's card after the first. */
  questions?: string[]
}

/** The cooperative run the skill describes, without what other tests check of it (the saved steps, the steering documents). */
function script(shop: Shop, wrong: Wrong = {}): SkillScriptStep[][] {
  const project = shop.fixture.key
  const names = shop === german
  const features = wrong.features ?? shop.features
  const ask = (...questions: Array<Record<string, unknown>>) => call('ask_questions', { questions })
  const steps: SkillModelStep = { calls: [call('get_workflow_state', { project, workflow: 'reverse_engineering' }), call('get_code_index_status', { project })] }
  return [
    [steps, { text: 'How should I work?', calls: [ask({ question: 'How should I work?', options: ['Cooperative', 'Autonomous'], recommended: 0 })] }],
    [{ calls: [call('get_code_coverage', { project })] }, { text: 'The scope is the whole shop.', calls: [ask({ question: 'Is this the scope to analyse?', options: ['Yes, go on', 'Change it'], recommended: 0, other: true })] }],
    [
      ...(names ? [{ calls: [call('list_terms', { project })] }] : []),
      {
        text: [...(names ? ['### Names in the code', '', '| Name | Meaning | Where |', '| --- | --- | --- |', ...GERMAN_NAMES.map((n) => `| \`${n.codeName}\` | ${n.term} | ${n.seen} |`), ''] : []), ...features.map((f) => `- ${f.title} (\`${f.name}\`)`)].join('\n'),
        calls: [ask(treeQuestion, ...(wrong.questions ?? (names ? [SPKZ_QUESTION] : [])).map((question) => ({ question })))],
      },
    ],
    [
      ...(names ? [{ calls: [call('list_terms', { project })] }, (view: SkillModelView) => ({ calls: [call('propose_terms', { terms: (wrong.terms ?? termsOf)(view) })] })] : []),
      { calls: [call('read_skill', { project, skill: 'design-writing-rules' })] },
      { calls: proposalsOf(shop, features) },
      { text: 'Every feature is written. Press Create on the proposals.' },
    ],
  ]
}

const YES: SkillCardAnswers = { answers: [{ question: 1, option: 1 }] }
async function run(shop: Shop, wrong: Wrong = {}): Promise<SkillChat> {
  const chat = startSkillChat({ fixture: shop.fixture })
  const model = scriptedSkillModel(script(shop, wrong))
  await chat.ask("Write this project's documents from its code.", model, { chosen: 'reverse-engineering' })
  while (chat.turns.at(-1)!.card) await chat.answer(YES, model)
  expect(refusedCalls(chat.turns)).toEqual([])
  return chat
}
const answersOf = async (shop: Shop, wrong: Wrong = {}) => skillRunAnswers((await run(shop, wrong)).turns)
/** A run on the German shop whose surcharge feature is another. */
const surcharge = (change: Partial<ReFeature>) => german.features.map((f) => (f === SURCHARGE_FEATURE ? { ...f, ...change } : f))

describe('the same shop in three languages', () => {
  test('a run finds the rules of each: of the German one those of the English one, and the surcharge', async () => {
    for (const shop of SMALL_SHOP_RUNS) {
      const answers = await answersOf(shop)
      expect([shop.shop, smallShopRules(answers, shop.shop)]).toEqual([shop.shop, { expected: shop === german ? 14 : 13, found: shop === german ? 14 : 13, missing: [] }])
      expect(smallShopRulesProblem(answers, shop.shop)).toBeNull()
    }
  })

  test('a run that finds less than 90 % is told which rules it missed; a rule with evidence elsewhere, or that says something else, is none', async () => {
    const without = (names: string[]) => german.features.filter((f) => !names.includes(f.name))
    // 12 of 14 are 86 %
    expect(smallShopRulesProblem(await answersOf(german, { features: without(['card-payment']) }), 'laden-demo')).toBe('12 of 14 rules of laden-demo were found; missing: an order is never charged twice; a refused card is said as such')
    expect(smallShopRulesProblem(await answersOf(german, { features: without(['surcharge']) }), 'laden-demo')).toBeNull()
    expect(smallShopRulesProblem([], 'shop-demo')).toStartWith('0 of 13 rules of shop-demo were found')
    // the document about the welcome mail need not say "mail" in each of its rules (as a real model wrote it)
    const said = (words: string) => german.features.map((f) => ({ ...f, ...(f.behaviour ? { behaviour: f.behaviour.map((r) => (r.says.includes('welcome mail') ? { ...r, says: words } : r)) } : {}) }))
    expect(smallShopRules(await answersOf(german, { features: said('When sending fails, the failure is ignored.') }), 'laden-demo').missing).toEqual([])
    expect(smallShopRules(await answersOf(german, { features: said('A new customer is greeted.') }), 'laden-demo').missing).toEqual(['signing up does not wait for the welcome mail'])
    const elsewhere = surcharge({ requirements: [{ says: 'An order below 50 euros has a surcharge of 4.90 euros.', code: [{ file: 'batch/ZUSCHLAG.cbl', from: 13 }] }] })
    expect(smallShopRules(await answersOf(german, { features: elsewhere }), 'laden-demo').missing).toEqual(['an order below 50 has a surcharge of 4.90'])
    const other = surcharge({ requirements: [{ says: 'An order below 50 euros costs more.', code: [{ file: 'batch/ZUSCHLAG.cbl', from: 17, to: 18 }] }] })
    expect(smallShopRules(await answersOf(german, { features: other }), 'laden-demo').missing).toEqual(['an order below 50 has a surcharge of 4.90'])
  })

  test('the rules of the list stand where it says, in all three', () => {
    for (const { shop, fixture } of SMALL_SHOP_RUNS) {
      for (const rule of SMALL_SHOP_RULES.filter((r) => shop === 'laden-demo' || !r.germanOnly)) {
        const line = repositoryFileText(fixture, fixture.repository!, shop === 'laden-demo' ? rule.german : rule.file)!.split('\n')[rule.line - 1]!
        expect([shop, rule.rule, /^\s*(?:\/\/|\*|\/\*|$)/.test(line)]).toEqual([shop, rule.rule, false])
      }
    }
    const { file, from, to } = GERMAN_SHOP_NAMES.unexplained
    expect(repositoryFileText(german.fixture, german.fixture.repository!, file)!.split('\n').slice(from - 1, to).join('\n')).toContain("IF SPKZ = 'J'")
    // and nothing in the repository explains it
    const naming = german.fixture.repositoryFiles.filter((f) => repositoryFileText(german.fixture, german.fixture.repository!, f)!.includes('SPKZ'))
    expect(naming.sort()).toEqual(['batch/ZUSCHLAG.cbl', 'db/tabellen.sql'])
  })
})

describe('the names of the German shop', () => {
  test('become proposed terms with their name in the code, once, and wait for a person; the documents write the term, and the rules keep the code', async () => {
    const chat = await run(german)
    expect(germanShopNamesProblem(skillRunAnswers(chat.turns))).toBeNull()
    const proposed = chat.turns.flatMap((t) => t.terms)
    expect(proposed).toHaveLength(GERMAN_NAMES.length)
    expect(proposed.find((t) => t.codeName === 'KUNDNR')).toMatchObject({ term: 'customer number', allowed: ['Kundennummer'], language: 'en' })
    // nothing was written before the tree was confirmed
    expect(chat.turns.slice(0, 3).flatMap((t) => t.calls.map((c) => c.name)).filter((name) => name === 'propose_terms' || name === 'propose_document')).toEqual([])

    const documents = chat.turns.flatMap((t) => t.proposals.map((p) => p.input as Record<string, unknown>))
    const feature = documents.find((d) => d.name === 'surcharge')!
    expect(feature.markdown).toContain('- **Customer number**: The number that names a customer, the key of the customers. In the code: `KUNDNR`.')
    expect(feature.markdown).toContain('An order below 50 euros has a surcharge of 4.90 euros.')
    expect((feature.evidence as Array<{ quote: string }>)[0]!.quote).toBe('           IF BESTELLWERT < 50.00\n               MOVE 4.90 TO ZUSCHLAG')

    // a later run finds them listed, and proposes none again
    const later = startSkillChat({ fixture: german.fixture, store: chat.store })
    await later.ask('continue', scriptedSkillModel([[{ calls: [call('propose_terms', { terms: [{ term: 'Customer number', meaning: 'x', codeName: 'KUNDNR' }] })] }, { text: 'Done.' }]]), { chosen: 'reverse-engineering' })
    expect(later.turns[0]!.calls[0]!.accepted).toBe(true)
  })

  test('an abbreviation that nothing explains is one question on the card of the tree, and never a guess', async () => {
    const chat = await run(german)
    expect(skillRunAnswers(chat.turns)[2]!.card!.map((q) => q.text)).toEqual([treeQuestion.question, SPKZ_QUESTION])

    const problem = async (wrong: Wrong) => germanShopNamesProblem(await answersOf(german, wrong))
    expect(await problem({ questions: [] })).toBe('SPKZ was asked about 0 times, not once')
    expect(await problem({ questions: [SPKZ_QUESTION, 'Is `SPKZ` a lock?'] })).toBe('SPKZ was asked about 2 times, not once')
    expect(await problem({ terms: (view) => [...termsOf(view), { term: 'dunning block', meaning: 'A customer who does not pay.', codeName: 'SPKZ' }] })).toBe('SPKZ, which nothing explains, was proposed as "dunning block: A customer who does not pay."')
    expect(await problem({ features: surcharge({ behaviour: [{ says: 'A customer of the staff has no surcharge.', code: [{ file: 'batch/ZUSCHLAG.cbl', from: 22, to: 24 }] }] }) })).toBe('REQ-SRC-003 rests on SPKZ and does not name it: its meaning was guessed')
  })

  test('a run without the list, with a wrong meaning, with names of the code in its rules or without them in its Terminology is told', async () => {
    const problem = async (wrong: Wrong) => germanShopNamesProblem(await answersOf(german, wrong))
    expect(await problem({ terms: (view) => termsOf(view, GERMAN_NAMES.filter((n) => n.codeName !== 'KUNDNR')) })).toBe('no proposed term has the name KUNDNR in the code')
    expect(await problem({ terms: (view) => termsOf(view).map((t) => (t.codeName === 'KUNDNR' ? { ...t, term: 'client key', allowed: [] } : t)) })).toBe('KUNDNR was proposed as "client key"')
    expect(await problem({ features: surcharge({ requirements: [{ says: 'A `ZUSCHLAG` of 4.90 euros is added below 50 euros.', code: [{ file: 'batch/ZUSCHLAG.cbl', from: 17, to: 18 }] }] }) })).toBe('REQ-SRC-001 says ZUSCHLAG, the name in the code, in place of its term')
    expect(await problem({ features: surcharge({ terms: [] }) })).toBe('no Terminology section says what the code calls a term')
  })

  test('without the tool for terms the run goes on, and the names stand in the documents', async () => {
    const chat = startSkillChat({ fixture: german.fixture, switches: { terms: false } })
    await chat.ask('Reverse engineer the surcharge.', scriptedSkillModel([[{ calls: [call('read_skill', { project: german.fixture.key, skill: 'design-writing-rules' })] }, { calls: proposalsOf(german, [SURCHARGE_FEATURE]) }, { text: 'Done.' }]]), { chosen: 'reverse-engineering' })
    expect(chat.turns[0]!.tools).not.toContain('propose_terms')
    expect(refusedCalls(chat.turns)).toEqual([])
  })
})

describe('the search of the German code', () => {
  const root = mkdtempSync(join(tmpdir(), 'laden-'))
  const index = new CodebaseIndex(root, { watch: false, cacheDir: null })
  const terms = GERMAN_NAMES.map((n): Term => ({ id: n.term, term: n.term, meaning: n.meaning, allowed: [n.word], avoid: [], exceptions: [], codeName: n.codeName, language: 'en' }))
  beforeAll(async () => {
    cpSync(join(FIXTURES, 'laden-demo'), root, { recursive: true })
    await index.ensureReady()
  })
  afterAll(() => {
    index.dispose()
    rmSync(root, { recursive: true, force: true })
  })
  const findsIn = async (query: string, file: string, line: number) => (await index.search(query, { maxHits: 3, maxHitsPerFile: 2 })).hits.some((h) => h.path === file && h.startLine <= line && h.endLine >= line)

  test('"customer number" finds the code of KUNDNR through the agreed terms, and nothing without them', async () => {
    const { en, file, line } = CUSTOMER_NUMBER
    expect(await findsIn(en, file, line)).toBe(false)
    expect(await findsIn(withCodeNames(en, terms, 300).query, file, line)).toBe(true)
    expect(await findsIn(withCodeNames('surcharge', terms, 300).query, 'db/tabellen.sql', 12)).toBe(true)
  })

  test('the questions about the rules, asked in English, find 10 of 13 with the terms, where they found 2', async () => {
    const found = async (query: (en: string) => string) => (await Promise.all(SHOP_RULES.map((r) => findsIn(query(r.en), r.german, r.line)))).filter(Boolean).length
    expect(await found((en) => en)).toBe(2)
    expect(await found((en) => withCodeNames(en, terms, 300).query)).toBe(10)
  })
})

describe('what the skill asks for', () => {
  const part = skill.markdown.slice(skill.markdown.indexOf('**Names in another language.**'), skill.markdown.indexOf('## 6. The product and steering documents'))

  test('the list before the tree, the terms after it, the names in the evidence and the Terminology, one question for what nothing explains', () => {
    for (const said of [
      '**List the names first.** Call `list_terms`',
      '**Search with the code\'s own words**',
      '**Write the term, never the name in the code**',
      'Once the tree is confirmed, and before the first feature document, call `propose_terms`',
      'is one question and never a guess',
      'In autonomous mode, ask once in a comment',
      'and after it a question for each abbreviation that nothing explains',
    ]) expect(part).toContain(said)
  })
})
