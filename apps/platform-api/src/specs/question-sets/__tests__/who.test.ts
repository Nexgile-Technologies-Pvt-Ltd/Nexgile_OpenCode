/** QAL-1: what is made of answers, without the name of somebody whose account is deleted (question-sets/who.ts). */
import { expect, test } from 'bun:test'
import { saidBy, withoutAnswerer } from '../who.ts'

test('the name goes out wherever a text says who answered what, and the role stays', () => {
  for (const [name, role] of [['Ada Byron', 'Dispatch'], ['Ada Byron', null], ['ada@client.test', 'Sales'], ['Byron, Ada (new)', 'Sales'], ['$& [x]*', 'a|b'], ['贝克', '销售'], ['👩‍💻', null]] as const) {
    const [who, gone] = [saidBy(name, role), saidBy('Someone who has left', role)]
    const said = (one: string) => `How long?\n${one}, Bo Li (Sales): 14 days\nBo Li (Sales), ${one}: does not know.\nNote of ${one}: we ask Ada first\nAnswers to "How long?", 2026-12-01: 14 days (Bo Li (Sales), ${one}); never (${one})`
    expect(withoutAnswerer(said(who), name, role)).toBe(said(gone))
    expect(withoutAnswerer(said(gone), name, role)).toBe(said(gone))
    // somebody who has another name from today
    expect(withoutAnswerer(said(who), name, role, 'Ada $& New')).toBe(said(saidBy('Ada $& New', role)))
  }
})

test('nobody else loses their name, and what somebody typed stays', () => {
  for (const text of ['Ada Byronski (Dispatch): yes', 'Dr. Ada Byron (Dispatch): yes', 'Ada Byron (Sales): yes', 'Ada Byron: yes', 'We ask Ada Byron (Dispatch) on Monday', '']) expect(withoutAnswerer(text, 'Ada Byron', 'Dispatch')).toBe(text)
  // without a role, "Ada Byron (Sales)" is somebody else, or an answer for another set
  expect(withoutAnswerer('Ada Byron (Sales): yes', 'Ada Byron', null)).toBe('Ada Byron (Sales): yes')
  expect(withoutAnswerer('A: yes', '', null)).toBe('A: yes')
})

test('a long note does not hold the job', () => {
  const start = performance.now()
  withoutAnswerer('Note of , ('.repeat(1000), 'Ada Byron', 'Dispatch')
  expect(performance.now() - start).toBeLessThan(200)
})
