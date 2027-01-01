/** DPH-5: how often is asked, and what becomes of a requirement after each answer. */
import { describe, expect, test } from 'bun:test'
import type { Filled, FirstSaid, Look, LookedCase, LookedFinding } from '../depth-check.ts'
import { afterFill, afterLook, casesToLookAt, countsOfCourses, DEPTH_ROUNDS, endedEarly, newCourse, withFindings, type RequirementCourse, type RequirementFill } from '../depth-course.ts'

const IDS = ['normal_way', 'wrong_input', 'limits', 'no_right', 'done_twice']

describe('the course of a requirement', () => {
  const answered: LookedCase = { is: 'answered', where: 'a1', words: 'it is so' }
  const missing: LookedCase = { is: 'missing', source: null, why: 'Nobody says it.' }
  const look = (cases: Record<string, LookedCase>): Look => new Map(Object.entries(cases))
  const all = (is: LookedCase) => look(Object.fromEntries(IDS.map((id) => [id, is])))
  const fillOf = (cases: Record<string, Filled>, findings: Record<number, Filled> = {}): RequirementFill => ({ cases: new Map(Object.entries(cases).map(([id, filled]) => [id, { filled, key: id }])), findings: new Map(Object.entries(findings).map(([i, filled]) => [Number(i), { filled, key: `f${i}` }])) })
  const criteria: Filled = { do: 'criteria', criteria: [{ text: 'WHEN x THEN y', from: { where: 'S1', words: 'x is y' } }] }
  const o = { askOf: (id: string) => `What about ${id}?`, isLikely: () => false, mayChange: () => true }
  const states = (c: RequirementCourse) => Object.fromEntries(Object.entries(c.cases).map(([id, one]) => [id, one.is]))
  const contradiction: LookedFinding = { kind: 'contradicts', where: 'a1', words: 'five thousand', other: { where: 'S2', words: 'ten thousand' }, why: 'Two limits.' }

  test('a complete one costs one look', () => {
    const c = afterLook(newCourse(IDS), all(answered), o)
    expect(c).toMatchObject({ step: 'done', rounds: 1 })
    expect(casesToLookAt(c)).toEqual([])
  })
  test('two rounds: only what was filled is looked at again', () => {
    const first = afterLook(newCourse(IDS), look({ normal_way: answered, wrong_input: missing, limits: { is: 'not_needed', why: 'No number.' }, no_right: missing, done_twice: { is: 'open', where: 'q', words: 'What twice?' } }), o)
    expect(first).toMatchObject({ step: 'fill', rounds: 1 })
    const filled = afterFill(first, fillOf({ wrong_input: criteria, no_right: { do: 'question', question: { question: 'Who?', why: '', answers: [], who: null } } }), o)
    expect(filled.step).toBe('look')
    expect(casesToLookAt(filled)).toEqual(['wrong_input'])
    const last = afterLook(filled, look({ wrong_input: answered }), o)
    expect(last).toMatchObject({ step: 'done', rounds: 2 })
    expect(states(last)).toEqual({ normal_way: 'answered', wrong_input: 'answered', limits: 'not_needed', no_right: 'question', done_twice: 'question' })
  })
  test('no agreement: after three looks a question holds both reasons, and nobody is asked a fourth time', () => {
    let c = newCourse(['limits'])
    let looks = 0
    for (; c.step !== 'done'; ) {
      c = afterLook(c, look({ limits: { is: 'missing', source: null, why: `Look ${++looks}: nothing for exactly 5,000.` } }), o)
      if (c.step === 'fill') c = afterFill(c, fillOf({ limits: { do: 'not_needed', why: 'There is no limit.' } }), o)
    }
    expect(looks).toBe(DEPTH_ROUNDS)
    expect(c.cases.limits).toMatchObject({ is: 'question', question: { question: 'What about limits?', answers: [], reasons: { writer: 'There is no limit.', reader: 'Look 3: nothing for exactly 5,000.' } } })
  })
  test('the writer names the words of the page that answer it: the reader decides, and a doubt of its own is settled by them', () => {
    const rule: Filled = { do: 'answered', where: 'a7', words: 'of two changes the first is saved' }
    const c = afterFill(afterLook(newCourse(['done_twice']), look({ done_twice: missing }), o), fillOf({ done_twice: rule }), o)
    expect(c).toMatchObject({ step: 'look', cases: { done_twice: { is: 'look', said: '"of two changes the first is saved"' } } })
    expect(states(afterLook(c, look({ done_twice: { ...answered, where: 'a7' } }), o))).toEqual({ done_twice: 'answered' })
    expect(afterLook(c, look({ done_twice: missing }), o).step).toBe('fill')
    // whoever says the same as before, without a word why, does not outweigh it
    const again = (source: { where: string; words: string } | null, why = ''): Look => look({ done_twice: { is: 'missing', source, why } })
    const first = { where: 'S1', words: 'The first change is kept.' }
    const claimed = afterFill(afterLook(newCourse(['done_twice']), again(first), o), fillOf({ done_twice: rule }), o)
    expect(afterLook(claimed, again(first), o)).toMatchObject({ step: 'done', cases: { done_twice: { is: 'answered', at: { where: 'a7', words: 'of two changes the first is saved' }, question: null } } })
    expect(afterLook(claimed, again(null), o).step).toBe('done')
    for (const more of [again(first, 'It does not say who is told.'), again({ where: 'S2', words: 'The first change is kept.' }), again({ where: 'S1', words: 'Whoever comes second reads what the other one wrote.' })]) expect(afterLook(claimed, more, o).step).toBe('fill')
    const spared = afterFill(afterLook(newCourse(['done_twice']), again(first), o), fillOf({ done_twice: { do: 'not_needed', why: 'It is a rule.' } }), o)
    expect(afterLook(spared, again(first), o)).toMatchObject({ step: 'done', cases: { done_twice: { is: 'not_needed', at: null, why: 'It is a rule.' } } })
    // what it wrote since is what counts, not the words that it named before
    const wrote = afterFill(afterLook(claimed, again(first, 'Who is told?'), o), fillOf({ done_twice: { do: 'criteria', criteria: [{ text: 'THEN the second person is told', from: first }] } }), o)
    expect(afterLook(wrote, again(first), o).step).toBe('done')
    expect(states(afterLook(wrote, again(first), o))).toEqual({ done_twice: 'question' })
    const likely = { ...o, isLikely: () => true }
    const doubt = afterLook(newCourse(['done_twice']), look({ done_twice: { is: 'not_needed', why: 'It is a rule.' } }), likely)
    expect(afterFill(doubt, fillOf({ done_twice: rule }), likely)).toMatchObject({ step: 'done', cases: { done_twice: { is: 'answered', at: { where: 'a7', words: 'of two changes the first is saved' }, why: '', doubt: false } } })
  })
  test('the writer names a question of the page that asks it already: the case is asked there, and nobody is asked again', () => {
    const there: Filled = { do: 'asked', where: 'Q3', words: 'Who may do it twice?' }
    const c = afterFill(afterLook(newCourse(['done_twice']), look({ done_twice: missing }), o), fillOf({ done_twice: there }), o)
    expect(c).toMatchObject({ step: 'done', cases: { done_twice: { is: 'question', at: { where: 'Q3', words: 'Who may do it twice?' }, question: null } } })
    expect(countsOfCourses([c])).toMatchObject({ answered: 0, asked: 1 })
  })
  test('nonsense: asked once more, then "not looked at", never "answered"', () => {
    const once = afterLook(newCourse(['limits', 'no_right']), null, o)
    expect(once).toMatchObject({ step: 'look', rounds: 0, tries: 1 })
    const twice = afterLook(once, null, o)
    expect(twice).toMatchObject({ step: 'done', rounds: 1, tries: 0 })
    expect(states(twice)).toEqual({ limits: 'not_looked', no_right: 'not_looked' })
  })
  test('half an answer: only the rest is asked again', () => {
    const half = afterLook(newCourse(['limits', 'no_right']), look({ limits: missing }), o)
    expect(half.step).toBe('look')
    expect(casesToLookAt(half)).toEqual(['no_right'])
    expect(states(afterLook(half, null, o))).toEqual({ limits: 'gap', no_right: 'not_looked' })
    expect(afterLook(half, null, o).step).toBe('fill')
  })
  test('a writer that says nothing twice: what is missing becomes a question, and what it wrote is read', () => {
    const c = afterLook(newCourse(['limits', 'no_right']), look({ limits: missing, no_right: missing }), o)
    const once = afterFill(c, fillOf({ limits: criteria }), o)
    expect(once).toMatchObject({ step: 'fill', tries: 1 })
    const twice = afterFill(once, null, o)
    expect(twice.step).toBe('look')
    expect(states(twice)).toEqual({ limits: 'look', no_right: 'question' })
    expect(twice.cases.no_right!.question).toMatchObject({ question: 'What about no_right?', why: 'Nobody says it.', reasons: null })
    expect(afterFill(afterFill(c, null, o), null, o)).toMatchObject({ step: 'done' })
  })
  test('a wrong criterion of the agent is changed and what rested on it is looked at again; one of a person is offered', () => {
    const c = withFindings(afterLook(newCourse(['limits', 'no_right']), look({ limits: answered, no_right: { ...answered, where: 'a2' } }), o), [contradiction])
    expect(c.step).toBe('fill')
    const change: Filled = { do: 'change', where: 'a1', text: 'ten thousand', from: { where: 'S2', words: 'ten thousand' } }
    const own = afterFill(c, fillOf({}, { 0: change }), o)
    expect(own).toMatchObject({ step: 'look', findings: [{ is: 'changed', offer: { where: 'a1', text: 'ten thousand' } }] })
    expect(casesToLookAt(own)).toEqual(['limits'])
    const theirs = afterFill(c, fillOf({}, { 0: change }), { ...o, mayChange: () => false })
    expect(theirs).toMatchObject({ step: 'done', findings: [{ is: 'told', offer: { where: 'a1' } }] })
  })
  test('the writer may say that a finding is no mistake; the same one is not found again', () => {
    const c = withFindings(afterLook(newCourse(['limits']), look({ limits: missing }), o), [contradiction])
    const next = afterFill(c, fillOf({ limits: criteria }, { 0: { do: 'nothing', why: 'It is the limit of a file.' } }), o)
    expect(next.findings[0]).toMatchObject({ is: 'none', said: 'It is the limit of a file.' })
    const last = withFindings(afterLook(next, look({ limits: answered }), o), [contradiction])
    expect(last).toMatchObject({ step: 'done', findings: [{ is: 'none' }] })
    expect(last.findings).toHaveLength(1)
  })
  test('two sources that differ are always told, whatever the page says now; a rule that a source has twice needs no writer', () => {
    const differ: LookedFinding = { kind: 'sources_differ', where: 'S1', words: 'seven years', other: { where: 'S2', words: 'ten years' }, why: 'Two times.' }
    const twice: LookedFinding = { kind: 'twice', where: 'S1', words: 'reminded after three days', other: { where: 'S1', words: 'three days, then a reminder' }, why: '' }
    const done = afterLook(newCourse(['limits']), look({ limits: answered }), o)
    const c = withFindings(done, [differ, twice])
    expect(c).toMatchObject({ step: 'fill', findings: [{ is: 'gap' }, { is: 'told' }] })
    expect(withFindings(done, [twice])).toMatchObject({ step: 'done', findings: [{ is: 'told' }] })
    for (const [filled, said] of [[{ do: 'nothing', why: 'The auditor says ten, and so does the page.' }, 'The auditor says ten, and so does the page.'], [criteria, ''], [{ do: 'change', where: 'a1', text: 'ten years', from: { where: 'S2', words: 'ten years' } }, '']] as const) expect(afterFill(c, fillOf({}, { 0: filled }), o).findings[0]).toMatchObject({ is: 'told', said })
    expect(afterFill(c, fillOf({}, { 0: { do: 'question', question: { question: 'Seven or ten?', why: '', answers: [], who: null } } }), o).findings[0]).toMatchObject({ is: 'question' })
  })
  test('WLK-1: two sources that differ are told nobody once a person decided which one holds', () => {
    const differ: LookedFinding = { kind: 'sources_differ', where: 'S1', words: 'seven years', other: { where: 'S2', words: 'ten years' }, why: 'Two times.' }
    const c = withFindings(afterLook(newCourse(['limits']), look({ limits: answered }), o), [differ])
    expect(afterFill(c, fillOf({}, { 0: { do: 'decided', where: 'S3', words: 'Ten years, as the auditor requires' } }), o)).toMatchObject({ step: 'done', findings: [{ is: 'none', said: '"Ten years, as the auditor requires"' }] })
    const change = { do: 'change' as const, where: 'a1', text: 'It keeps them for ten years', from: { where: 'S3', words: 'Ten years' } }
    expect(afterFill(c, fillOf({}, { 0: { ...change, isDecided: true } }), o).findings[0]).toMatchObject({ is: 'changed' })
    expect(afterFill(c, fillOf({}, { 0: change }), o).findings[0]).toMatchObject({ is: 'told' })
    // the words of a person stay theirs
    expect(afterFill(c, fillOf({}, { 0: { ...change, isDecided: true } }), { ...o, mayChange: () => false }).findings[0]).toMatchObject({ is: 'told', offer: { where: 'a1' } })
  })
  test('one agent alone does not talk away what the words bring up', () => {
    const likely = { ...o, isLikely: (id: string) => id === 'limits' }
    const no: LookedCase = { is: 'not_needed', why: 'No number.' }
    const c = afterLook(newCourse(['limits', 'no_right']), look({ limits: no, no_right: no }), likely)
    expect(states(c)).toEqual({ limits: 'gap', no_right: 'not_needed' })
    expect(c.cases.limits).toMatchObject({ doubt: true, why: 'No number.' })
    // the writer sees it so too, says nothing of it, or writes a criterion
    expect(afterFill(c, fillOf({ limits: { do: 'not_needed', why: 'There is none.' } }), likely)).toMatchObject({ step: 'done', cases: { limits: { is: 'not_needed', why: 'No number.', doubt: false } } })
    expect(afterFill(afterFill(c, null, likely), null, likely)).toMatchObject({ step: 'done', cases: { limits: { is: 'not_needed', doubt: false } } })
    expect(endedEarly(c)).toMatchObject({ cases: { limits: { is: 'not_needed' } } })
    const written = afterFill(c, fillOf({ limits: criteria }), likely)
    expect(written).toMatchObject({ step: 'look', cases: { limits: { is: 'look', doubt: false } } })
    // a reader that still says so has heard the writer before
    expect(afterLook(afterFill(afterLook(newCourse(['limits']), look({ limits: missing }), likely), fillOf({ limits: { do: 'not_needed', why: 'There is none.' } }), likely), look({ limits: no }), likely)).toMatchObject({ step: 'done', cases: { limits: { is: 'not_needed' } } })
  })
  test('two readers do not agree: the writer decides, and nobody looks again but at what it wrote', () => {
    const likely = { ...o, isLikely: () => true }
    const refused = (first: FirstSaid): Look => look({ limits: { is: 'missing', source: null, why: 'Nothing for exactly 5,000.', first } })
    const said: FirstSaid[] = [{ is: 'answered', at: { where: 'a1', words: 'up to 5,000 euros' } }, { is: 'not_needed', why: 'No number.' }]
    for (const first of said) {
      const c = afterLook(newCourse(['limits']), refused(first), likely)
      expect(c).toMatchObject({ step: 'fill', cases: { limits: { is: 'gap', first, doubt: false } } })
      expect(afterFill(c, fillOf({ limits: { do: 'answered', where: 'a2', words: 'of 5,000 euros or less' } }), likely)).toMatchObject({ step: 'done', cases: { limits: { is: 'answered', at: { where: 'a2', words: 'of 5,000 euros or less' }, why: '' } } })
      expect(afterFill(c, fillOf({ limits: { do: 'not_needed', why: 'It has no limit.' } }), likely)).toMatchObject({ step: 'done', cases: { limits: { is: 'not_needed', why: 'It has no limit.' } } })
      const written = afterFill(c, fillOf({ limits: criteria }), likely)
      expect(written.step).toBe('look')
      expect(written.cases.limits!.first).toBeUndefined()
      // the writer says nothing of it: a person is asked, and what is missing stays missing when it ends early
      expect(states(afterFill(afterFill(c, null, likely), null, likely))).toEqual({ limits: 'question' })
      expect(states(endedEarly(c))).toEqual({ limits: 'gap' })
    }
    // two readers agree that it is not needed: no writer has to
    expect(afterLook(newCourse(['limits']), look({ limits: { is: 'not_needed', why: 'No number.', isProven: true } }), likely)).toMatchObject({ step: 'done', cases: { limits: { is: 'not_needed', why: 'No number.', doubt: false } } })
  })
  test('a finding of the last look is told to a person', () => {
    let c = afterLook(newCourse(['limits']), look({ limits: missing }), o)
    c = afterFill(c, fillOf({ limits: criteria }), o)
    c = afterLook(c, look({ limits: missing }), o)
    c = afterFill(c, fillOf({ limits: criteria }), o)
    expect(withFindings(afterLook(c, look({ limits: answered }), o), [contradiction])).toMatchObject({ step: 'done', rounds: 3, findings: [{ is: 'told' }] })
  })
  test('ended early: nobody says "answered" of what nobody looked at, and what is missing stays missing', () => {
    const c = afterLook(newCourse(['limits', 'no_right']), look({ limits: missing }), o)
    expect(states(endedEarly(c))).toEqual({ limits: 'gap', no_right: 'not_looked' })
    expect(countsOfCourses([endedEarly(c), afterLook(newCourse(IDS), all(answered), o)])).toEqual({ requirements: 2, answered: 5, asked: 0, notNeeded: 0, missing: 1, notLooked: 1, changed: 0, told: 0 })
  })
  test('it always ends, whatever the agents say', () => {
    let seed = 7
    const likely = { ...o, isLikely: (id: string) => id === 'limits' }
    const pick = <T,>(some: readonly T[]): T => some[(seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648) % some.length]!
    for (let run = 0; run < 500; run++) {
      let c = newCourse(IDS)
      let steps = 0
      while (c.step !== 'done') {
        expect(++steps).toBeLessThanOrEqual(2 * 2 * DEPTH_ROUNDS)
        if (c.step === 'look') {
          c = afterLook(c, pick([null, look(Object.fromEntries(IDS.filter(() => pick([true, false])).map((id) => [id, pick([answered, missing, { is: 'not_needed', why: 'x' } as const])])))]), likely)
        if (pick([true, false])) c = withFindings(c, [contradiction])
        } else c = afterFill(c, pick([null, fillOf(Object.fromEntries(IDS.filter(() => pick([true, false])).map((id) => [id, pick<Filled>([criteria, { do: 'not_needed', why: 'x' }])])), pick<Record<number, Filled>>([{}, { 0: { do: 'nothing', why: 'x' } }]))]), likely)
      }
      expect(Object.values(states(c)).every((is) => ['answered', 'question', 'not_needed', 'not_looked'].includes(is))).toBe(true)
    }
  })
})
