/** OLD-6: the form, the numbers and the sentences of a change of words. */
import { describe, expect, test } from 'bun:test'
import { WORD_CHANGE_LIMITS, WORD_CHANGE_STATES, WORD_TEXT_SHOWS, WORD_TEXT_STATES, type WordChange } from '@nexgile/platform-client'
import { en } from '../../__tests__/fixtures'
import {
  budgetFault, budgetOffered, changeRow, changeSearch, costWords, countsOf, createBody, emptyForm, faultWords, firstShow, formProblem, isDecidable, isTypable, isUnderWay, isWorking, keepDecided, lookBody,
  listKey, partsOf, personOf, readChangeQuery, rulesOf, serverProblem, STATE_KEYS, stateWords, TEXT_STATE_KEYS, titleWords, typedFault, withoutRow, withRow, wordsProblem, type WordsForm,
} from '../model'
import { change, CHANGE, counts, look, text, uid } from './world'

const L = WORD_CHANGE_LIMITS
const say = (words: ReturnType<typeof stateWords>) => words.map((w) => en(w.key, w.values)).join(' ')
/** A form with these rows; the first one has the number 1. */
const form = (rows: Array<[from: string, to: string, meaning?: string]>, over: Partial<WordsForm> = {}): WordsForm => ({ ...emptyForm(), rows: rows.map(([from, to, meaning = ''], i) => ({ id: i + 1, from, to, meaning })), ...over })
const refused = (status: number, code: string, details?: Record<string, unknown>) => ({ status, code, message: 'x', details })

describe('the address', () => {
  test('names a change, the form, or nothing; what is not one is nothing', () => {
    expect(readChangeQuery(`?change=${CHANGE.toUpperCase()}`)).toBe(CHANGE)
    expect(readChangeQuery('?change=new')).toBe('new')
    for (const search of ['', '?change=', '?change=NEW', '?change=1', `?change=${CHANGE}x`, `?changes=${CHANGE}`, '?change=<script>']) expect(readChangeQuery(search)).toBeNull()
  })
  test('what other parts of the page have in it stays', () => {
    expect(changeSearch(CHANGE, '?chat=7')).toBe(`?chat=7&change=${CHANGE}`)
    expect(changeSearch('new', `?change=${CHANGE}&chat=7`)).toBe('?change=new&chat=7')
    expect(changeSearch(null, '?change=new&chat=7')).toBe('?chat=7')
    expect(changeSearch(null, '?change=new')).toBe('')
  })
})

describe('the form', () => {
  test('rows come and go, and each keeps its number; the last one is emptied', () => {
    const two = withRow(form([['policy', 'contract']]))
    expect(two.rows.map((r) => [r.id, r.from])).toEqual([[1, 'policy'], [2, '']])
    const third = withRow(withoutRow(changeRow(two, 2, { from: 'claim' }), 1))
    expect(third.rows.map((r) => [r.id, r.from])).toEqual([[2, 'claim'], [3, '']])
    expect(withoutRow(withoutRow(third, 2), 3).rows).toEqual([{ id: 4, from: '', to: '', meaning: '' }])
  })

  test('says what is missing and where, and does not mind an empty row between two', () => {
    expect(formProblem(emptyForm())).toEqual({ field: 'from-1', fault: 'missing' })
    expect(formProblem(form([['policy', ' ']]))).toEqual({ field: 'to-1', fault: 'missing' })
    expect(formProblem(form([['', 'contract']]))).toEqual({ field: 'from-1', fault: 'missing' })
    // a meaning alone is not a word
    expect(formProblem(form([['', '', 'What people sign']]))).toEqual({ field: 'from-1', fault: 'missing' })
    expect(formProblem(form([['policy', 'contract'], ['', ' '], ['claim', 'case']]))).toBeNull()
    expect(formProblem(form([['policy', 'contract'], ['claim', '']]))).toEqual({ field: 'to-2', fault: 'missing' })
  })

  test('signs alone are not a word, and a word, a meaning and a wish have a longest length', () => {
    for (const word of ['...', '—', '€', '(*)']) expect(formProblem(form([[word, 'contract']]))).toEqual({ field: 'from-1', fault: 'no_words' })
    for (const word of ['Police', '保険', 'полис', '3', "d'assurance"]) expect(formProblem(form([[word, 'contract']]))).toBeNull()
    expect(formProblem(form([['policy', 'x'.repeat(L.wordChars)]]))).toBeNull()
    expect(formProblem(form([['policy', 'x'.repeat(L.wordChars + 1)]]))).toEqual({ field: 'to-1', fault: 'too_long' })
    expect(formProblem(form([['policy', 'contract', `${'x'.repeat(L.meaningChars)}  `]]))).toBeNull()
    expect(formProblem(form([['policy', 'contract', 'x'.repeat(L.meaningChars + 1)]]))).toEqual({ field: 'meaning-1', fault: 'too_long' })
    const wish = (writing: string, way: WordsForm['way'] = 'rewrite') => formProblem(form([['policy', 'contract']], { way, writing }))
    expect(wish('x'.repeat(L.writingChars))).toBeNull()
    expect(wish('x'.repeat(L.writingChars + 1))).toEqual({ field: 'writing', fault: 'too_long' })
    // the wish is not asked for in the other way, and does not stand in it
    expect(wish('x'.repeat(L.writingChars + 1), 'exchange')).toBeNull()
  })

  test('rules are written again without another word when somebody says how', () => {
    expect(formProblem(form([['', '']], { way: 'rewrite', writing: 'Short sentences.' }))).toBeNull()
    expect(formProblem(form([['', '']], { way: 'rewrite', writing: ' ' }))).toEqual({ field: 'from-1', fault: 'missing' })
    expect(formProblem(form([['', '']], { way: 'exchange', writing: 'Short sentences.' }))).toEqual({ field: 'from-1', fault: 'missing' })
  })

  test('asks for what stands in it, without empty rows and what belongs to the other way', () => {
    const filled = form([[' policy ', 'contract', ' What people sign '], ['', ''], ['claim', 'case']], { language: 'de', writing: ' Short. ', grammar: false, keep: false })
    const words = [{ from: 'policy', to: 'contract', meaning: 'What people sign', language: 'de' as const }, { from: 'claim', to: 'case', meaning: '', language: 'de' as const }]
    expect(lookBody(filled)).toEqual({ way: 'exchange', words, grammar: false })
    expect(createBody(filled)).toEqual({ way: 'exchange', words, grammar: false, keep: false })
    expect(createBody({ ...filled, way: 'rewrite', keep: true })).toEqual({ way: 'rewrite', words, writing: 'Short.', keep: true })
  })

  test('what the server says of the second word shows at the second word, also behind an empty row', () => {
    const f = form([['policy', 'contract'], ['', ''], ['Policies', 'agreement']])
    expect(serverProblem(f, { index: 1, problem: 'twice' })).toEqual({ field: 'from-3', fault: 'twice' })
    expect(serverProblem(f, { index: 0, problem: 'same' })).toEqual({ field: 'to-1', fault: 'same' })
    expect(serverProblem(f, { index: 1, problem: 'no_words' })).toEqual({ field: 'to-3', fault: 'no_words' })
    // an answer of before, when there was one row more
    expect(serverProblem(f, { index: 2, problem: 'same' })).toBeNull()
    expect(serverProblem(f, null)).toBeNull()
  })

  test('each fault has its sentence with the right number', () => {
    const at = (field: 'writing' | 'from-1' | 'meaning-1', fault: 'too_long' | 'missing' = 'too_long') => say([faultWords({ field, fault })])
    expect([at('from-1'), at('meaning-1'), at('writing'), at('from-1', 'missing')]).toEqual(['At most 100 characters.', 'At most 1,000 characters.', 'At most 2,000 characters.', 'Fill this in.'])
  })

  test('counts the rules that change and those that need a person', () => {
    expect([rulesOf(look()), personOf(look())]).toEqual([1_204, 15])
    expect(rulesOf(look({ change: 0, person: [{ reason: 'both_words', rules: 2 }, { reason: 'no_code', rules: 1 }] }))).toBe(3)
  })
})

describe('what it costs', () => {
  test('an estimate, or nothing without an agent', () => {
    expect(say([costWords({ lowUsd: 0.21, highUsd: 0.4, measured: true })])).toBe('It costs about $0.21 to $0.40.')
    expect(say([costWords({ lowUsd: 0.0104, highUsd: 0.0131, measured: true })])).toBe('It costs about $0.01.')
    expect(say([costWords(null)])).toBe('No agent is needed, so it costs nothing.')
  })
  test('offers what is spent and a little more than the rest, in steps of five cents, never less than the least', () => {
    const offered = (spentUsd: number | null, highUsd: number, budgetUsd: number | null = null) => budgetOffered({ spentUsd, budgetUsd, estimate: { lowUsd: 0, highUsd, measured: false } })
    expect([offered(0, 0.4), offered(0.004, 0.4), offered(1.21, 0.5), offered(null, 0.001), offered(0, 0.4, 2)]).toEqual([0.5, 0.5, 1.85, 0.05, 2])
    // what it offers can be sent
    for (const spent of [0, 0.049, 0.05, 1, 9.99]) expect(budgetFault(String(offered(spent, 0.01)), spent)).toBeNull()
    expect(budgetOffered({ spentUsd: 0, budgetUsd: null, estimate: null })).toBe(L.budgetMinUsd)
  })
  test('an amount is refused when it is none, too small, too large, or spent already', () => {
    for (const typed of ['', 'abc', '-1', '0', '0.01', String(L.budgetMaxUsd + 1)]) expect(budgetFault(typed, 0)).toBe('wrong')
    expect([budgetFault('0.05', 0), budgetFault('10000', 0), budgetFault('1.2', 1.2), budgetFault('1.21', 1.2)]).toEqual([null, null, 'spent', null])
  })
})

describe('one change', () => {
  test('its name is what becomes what, or that the rules are written another way', () => {
    const named = (over: Partial<WordChange>) => titleWords(change(over), en, 'en')
    expect(named({})).toBe('“policy” becomes “contract”')
    expect(named({ words: [['claim', 'case'], ['case', 'claim']].map(([from, to]) => ({ from: from!, to: to!, meaning: '', language: 'en' as const })) })).toBe('“claim” becomes “case” and “case” becomes “claim”')
    expect(named({ way: 'rewrite', words: [], writing: 'Short.' })).toBe('The rules are written another way')
  })

  test('the list says what is in it: rules alone, or with the names and test cases that follow them', () => {
    const at = (over: Partial<WordChange>, kind: Parameters<typeof listKey>[1] = null) => en(listKey(change({ state: 'done', names: counts(), tests: counts(), ...over }), kind))
    expect(at({})).toBe('The rules, before and after')
    expect(at({ names: counts({ all: 2 }) })).toBe('All that changes, before and after')
    expect(at({ tests: counts({ all: 1 }) })).toBe('All that changes, before and after')
    expect(at({ names: counts({ all: 2 }) }, 'name')).toBe('The names, before and after')
    expect(at({ tests: counts({ all: 1 }) }, 'test')).toBe('The test cases, before and after')
    expect(at({ state: 'trial', names: counts({ all: 2 }) })).toBe('The trial, before and after')
  })

  test('says in each state what is there and what is left', () => {
    const at = (over: Partial<WordChange>) => say(stateWords(change(over)))
    expect(at({ trial: counts({ all: 10, waiting: 1, made: 9 }) })).toBe('An agent works on the trial. 1 rule is left.')
    expect(at({})).toBe('10 rules are done as a trial. Look at them below. If they are right, have the rest done.')
    expect(at({ state: 'making' })).toBe('The new words are being made. 1,180 rules are left.')
    expect(at({ state: 'ready', rules: counts({ all: 3, made: 1, person: 2 }) })).toBe('1 rule has its new words. They are not in the document yet.')
    expect(at({ state: 'ready', rules: counts({ all: 2, person: 2 }) })).toBe('No rule has new words that could go into a document. Look at the ones below.')
    expect(at({ state: 'putting', putting: 'rule', rules: counts({ all: 9, made: 4, changed: 5 }) })).toBe('The new words go into the documents. 4 are left.')
    // while the names are written, it counts names
    expect(at({ state: 'putting', putting: 'name', names: counts({ all: 12, made: 1 }) })).toBe('The new words go into the documents. 1 is left.')
    expect(at({ state: 'putting', putting: 'test', tests: counts({ all: 12, made: 7 }) })).toBe('The new words go into the documents. 7 are left.')
    expect(at({ state: 'done', rules: counts({ all: 9, changed: 8, proposed: 1 }) })).toBe('8 rules have their new words. 1 more waits as a suggestion, because people confirmed the rule.')
    expect(at({ state: 'done', rules: counts({ all: 1, changed: 1 }) })).toBe('1 rule has its new words.')
    // people confirmed all of them: none is said to have its new words
    expect(at({ state: 'done', rules: counts({ all: 9, proposed: 9 }) })).toBe('9 rules wait with their new words as suggestions, because people confirmed them.')
    expect(at({ state: 'done', rules: counts({ all: 1, proposed: 1 }) })).toBe('1 rule waits with its new words as a suggestion, because people confirmed it.')
    expect(at({ state: 'going_back', rules: counts({ changed: 3 }), names: counts({ changed: 1 }), tests: counts({ changed: 1 }) })).toBe('The old words come back. 5 are left.')
    expect(at({ state: 'back', rules: counts({ back: 8, kept: 1 }) })).toBe('The old words are back in 8 rules. 1 text stays as it is, because somebody changed it since.')
    expect(at({ state: 'back', rules: counts({ back: 8 }), terms: 'back' })).toBe('The old words are back in 8 rules.')
    expect(at({ state: 'back', rules: counts({ back: 8 }), terms: 'kept' })).toBe('The old words are back in 8 rules. The new word stays on the list of terms, because somebody changed the list since.')
    expect(at({ state: 'stopped' })).toBe('Stopped. No document was changed.')
    // stopped half way: what is in the documents is said
    expect(at({ state: 'stopped', rules: counts({ all: 9, changed: 4, proposed: 1, made: 4 }) })).toBe('Stopped. 5 rules have their new words already.')
  })

  test('says why it waits, with the reason of the last failure', () => {
    const at = (pause: NonNullable<WordChange['pause']>, error: string | null = null) => say(stateWords(change({ state: 'making', pause, error, rules: counts({ all: 9, waiting: 4 }) })))
    expect(at('budget')).toBe('The amount is spent. 4 rules are left. Allow more to go on.')
    expect(at('daily_limit')).toBe('The agents reached their limit for today. It goes on by itself tomorrow.')
    expect(at('failures')).toBe('Three tries failed one after the other, so it waits for you.')
    expect(at('agent_unavailable')).toBe('The agent cannot work now.')
    expect(at('failures', 'no_answer')).toBe("Three tries failed one after the other, so it waits for you. The agent's answer could not be read.")
  })

  test('is under way until it is over, and is asked often only while something happens by itself', () => {
    expect(WORD_CHANGE_STATES.filter((state) => isUnderWay({ state }))).toEqual(['trial', 'making', 'ready', 'putting', 'going_back'])
    expect(WORD_CHANGE_STATES.filter((state) => isWorking(change({ state })))).toEqual(['making', 'putting', 'going_back'])
    const trial = counts({ all: 10, waiting: 2 })
    expect([isWorking(change({ trial })), isWorking(change({ trial, pause: 'budget' })), isWorking(change({ state: 'making', pause: 'daily_limit' }))]).toEqual([true, false, false])
  })

  test('every state of a change and of a text has a name', () => {
    for (const key of [...WORD_CHANGE_STATES.map((s) => STATE_KEYS[s]), ...WORD_TEXT_STATES.map((s) => TEXT_STATE_KEYS[s])]) expect(en(key)).not.toContain('specs.')
  })

  test('shows first what a person has to look at', () => {
    const first = (over: Partial<WordChange>) => firstShow(change(over))
    expect(first({})).toBe('trial')
    expect(first({ state: 'making' })).toBe('all')
    expect([first({ state: 'ready' }), first({ state: 'done' })]).toEqual(['person', 'person'])
    expect(first({ state: 'ready', rules: counts({ all: 3, made: 3 }) })).toBe('all')
    expect([first({ state: 'back' }), first({ state: 'back', tests: counts({ kept: 1 }) })]).toEqual(['all', 'kept'])
  })
  test('counts each part of the list, the names and the test cases with it', () => {
    const c = change({ names: counts({ all: 12, person: 2, kept: 1 }), rules: counts({ all: 20, person: 3, proposed: 4 }) })
    expect(countsOf(c)).toEqual({ trial: 10, person: 5, proposed: 4, agent: 3, kept: 1, all: 33 })
    expect(Object.keys(countsOf(c)).toSorted()).toEqual([...WORD_TEXT_SHOWS].toSorted())
    // rules that are written again are all of an agent: there is nothing to choose
    expect(countsOf({ ...c, way: 'rewrite', byAgent: 20 }).agent).toBe(0)
  })
})

describe('one text', () => {
  test('is cut into the words that change and the rest, and nothing is lost', () => {
    const { before, beforeSpans } = text()
    expect(partsOf(before, beforeSpans).map((p) => (p.changed ? `[${p.text}]` : p.text)).join('')).toBe('A [policy] ends when nobody pays for the [policy].')
    expect(partsOf('policy', [{ from: 0, to: 6 }])).toEqual([{ text: 'policy', changed: true }])
    expect(partsOf('No word', [])).toEqual([{ text: 'No word', changed: false }])
    expect(partsOf('', [])).toEqual([])
    // a word that went leaves no empty part
    expect(partsOf('ab', [{ from: 1, to: 1 }]).map((p) => p.text)).toEqual(['a', 'b'])
    expect(partsOf('\u{1F600} policy', [{ from: 3, to: 9 }]).map((p) => p.text)).toEqual(['\u{1F600} ', 'policy'])
  })

  test('one that was decided here stays at its place; others go and come', () => {
    const [a, b, c, d] = [1, 2, 3, 4].map((n) => text({ id: uid(n), state: 'person' })) as [ReturnType<typeof text>, ReturnType<typeof text>, ReturnType<typeof text>, ReturnType<typeof text>]
    const left = { ...b, state: 'left' as const }
    const ids = (list: ReturnType<typeof keepDecided>) => list.map((t) => `${Number(t.id.slice(-2))} ${t.state}`)
    expect(ids(keepDecided([a, left, c], [a, c], [b.id]))).toEqual(['1 person', '2 left', '3 person'])
    // the server's word counts where it still names the text
    expect(ids(keepDecided([a, left], [a, { ...b, state: 'changed' }], [b.id]))).toEqual(['1 person', '2 changed'])
    // c was decided by somebody else, d is new
    expect(ids(keepDecided([a, left, c], [a, d], [b.id]))).toEqual(['1 person', '2 left', '4 person'])
    expect(ids(keepDecided([c], [a, d], []))).toEqual(['1 person', '4 person'])
  })

  test('is decided before it is in a document, and typed unless it is of a test case', () => {
    expect(WORD_TEXT_STATES.filter((state) => isDecidable({ state }))).toEqual(['made', 'person', 'left'])
    expect([isTypable(text()), isTypable(text({ kind: 'name' })), isTypable(text({ kind: 'test' }))]).toEqual([true, true, false])
  })
  test('own words: not empty, not longer than a rule may be, not the old ones', () => {
    expect([typedFault('  ', 'old'), typedFault('x'.repeat(L.textChars + 1), 'old'), typedFault(' old ', 'old'), typedFault('new', 'old'), typedFault('x'.repeat(L.textChars), 'old')]).toEqual(['missing', 'too_long', 'same_as_now', null, null])
  })
})

describe('what the API refuses', () => {
  const problem = (status: number, code: string, details?: Record<string, unknown>) => wordsProblem(refused(status, code, details))
  test('another change under way is named, so that the page can go there', () => {
    expect(problem(409, 'conflict', { reason: 'other_change', changeId: CHANGE })).toMatchObject({ stale: true, otherId: CHANGE })
  })
  test('each refusal has its own sentence, and the page reads again when it is behind', () => {
    const said = (status: number, code: string, details?: Record<string, unknown>) => {
      const p = problem(status, code, details)
      return [en(p.key, p.values), p.stale ?? false]
    }
    expect(said(409, 'conflict', { reason: 'nothing_to_change' })).toEqual(['No rule uses these words any more.', true])
    expect(said(409, 'conflict', { reason: 'change_state' })).toEqual(['It has moved on meanwhile. This is how it is now.', true])
    expect(said(503, 'feature_disabled')).toEqual(['Changing words is switched off at the moment.', true])
    expect(said(400, 'validation_failed')).toEqual(['These words cannot be taken. Look at them again.', false])
  })
  test('without a model for the agent, or without an answer, it says so in words', () => {
    for (const p of [problem(409, 'agent_not_ready', { reason: 'no_model' }), problem(500, 'internal'), wordsProblem(new TypeError('Failed to fetch')), problem(403, 'forbidden')]) {
      const sentence = en(p.key, p.values)
      expect(sentence.length).toBeGreaterThan(10)
      expect(sentence).not.toMatch(/specs\.|undefined|\{\{/)
    }
  })
  test('a change that is gone', () => {
    expect(problem(404, 'not_found')).toMatchObject({ key: 'specs.wordChanges.error.gone', isGone: true })
  })
})
