/** #2523: two people write the same words at the same moment. What stands there now is said, whichever form it was. */
import { describe, expect, test } from 'bun:test'
import { templateProblem } from '../../settings/pages/repository-templates-model'
import { writtenMeanwhile } from '../../shell/opened'
import { drawingProblem } from '../drawings/model'
import { senderProblem } from '../feedback/connect/model'
import { feedbackProblem } from '../feedback/model'
import { forksProblem } from '../forks/model'
import { isSameRule, labelProblem } from '../knowledge/label-model'
import { knowledgeProblem } from '../knowledge/model'
import { sharingProblem } from '../knowledge/sharing-model'
import { CHANGED_MEANWHILE } from '../components/SavedMeanwhile'
import { changedTo, saidMeanwhile } from '../meanwhile'
import { overlapProblem } from '../overlaps/model'
import { placesProblem } from '../places/model'
import { upgradesProblem } from '../platform-upgrades/model'
import { skillProblem } from '../skills/skills-model'
import { specsProblem } from '../specs-errors'
import { setsProblem } from '../tests/ai/model'
import { versionProblem } from '../versions/store'

const refusal = (code: string, details: unknown) => Object.assign(new Error(code), { status: 409, code, details })
const changed = (now: unknown) => refusal('conflict', { reason: 'changed_meanwhile', now })

describe('what stands there now', () => {
  test('comes with the refusal, and only with this one', () => {
    expect(writtenMeanwhile(changed({ title: 'Refunds' }))).toEqual({ title: 'Refunds' })
    expect(writtenMeanwhile(changed({ note: null }))).toEqual({ note: null })
    // the title and the name of a page: the code is that of its text
    expect(writtenMeanwhile(refusal('stale_revision', { reason: 'changed_meanwhile', title: 'Refunds', name: 'refunds', now: { title: 'Refunds' } }))).toEqual({ title: 'Refunds' })
    // parts of Specs that do not say what stands there now: a form says that something was changed
    expect(writtenMeanwhile(changed(undefined))).toEqual({})
    expect(saidMeanwhile(changed(undefined))).toEqual(CHANGED_MEANWHILE)
    for (const other of [refusal('stale_revision', { title: 'Refunds', name: 'refunds' }), refusal('stale_revision', undefined), refusal('conflict', { reason: 'moved_meanwhile', now: { title: 'Refunds' } }), new Error('offline'), null]) {
      expect(writtenMeanwhile(other)).toBeNull()
      expect(saidMeanwhile(other)).toBeNull()
      expect(changedTo(other, 'title')).toBeNull()
    }
  })
  test('is said in the words that the other person wrote', () => {
    expect(saidMeanwhile(changed({ title: 'Refunds' }))).toEqual({ key: 'specs.meanwhile.changedTo', values: { now: 'Refunds' }, stale: true })
    expect(saidMeanwhile(changed({ title: 'Refunds', description: 'Money\nback' }))?.values).toEqual({ now: 'Refunds · Money\nback' })
    expect(saidMeanwhile(changed({ say: { verdict: 'maybe', reason: 'Look at it' } }), () => 'Perhaps: Look at it')?.values).toEqual({ now: 'Perhaps: Look at it' })
    expect(changedTo(changed({ name: 'Refunds' }), 'name')).toMatchObject({ key: 'specs.meanwhile.changedTo', values: { now: 'Refunds' } })
    expect(changedTo(changed({ name: 'Refunds' }), 'description')).toBeNull()
  })
  test('a long one is cut without half an emoji, and says so', () => {
    expect(saidMeanwhile(changed({ description: `${'a'.repeat(199)}🧾 and so on` }))?.values).toEqual({ now: `${'a'.repeat(199)}…` })
    expect(saidMeanwhile(changed({ description: 'b'.repeat(200) }))?.values).toEqual({ now: 'b'.repeat(200) })
  })
  test('somebody took it back, or it is no text', () => {
    for (const now of [{ note: null }, { description: '  ' }, { title: '', description: null }]) expect(saidMeanwhile(changed(now))?.key).toBe('specs.meanwhile.takenBack')
    expect(saidMeanwhile(changed({ rule: 'no_copy' }))?.key).toBe('specs.meanwhile.changed')
    expect(saidMeanwhile(changed({ rule: null, connections: ['a'] }))?.key).toBe('specs.meanwhile.changed')
  })
})

test.each(Object.entries({ specsProblem, overlapProblem, drawingProblem, versionProblem, setsProblem, placesProblem, knowledgeProblem, labelProblem, sharingProblem, feedbackProblem, senderProblem, forksProblem, skillProblem, templateProblem }))('the form says it: %s', (_, problemOf) => {
  expect(problemOf(changed({ name: 'Refunds' }))).toMatchObject({ key: 'specs.meanwhile.changedTo', values: { now: 'Refunds' } })
})

test('the form of an upgrade shows name, files and systems one by one, and says above them that they were changed', () => {
  expect(upgradesProblem(changed({ name: 'Refunds' }))).toEqual(CHANGED_MEANWHILE)
})

test('the rule of a label is sent when this person changed it, not when they only gave it another name', () => {
  const was = { rule: 'connections', connections: ['a', 'b'] } as const
  const draft = (rule: 'connections' | 'no_copy' | null, ...connections: string[]) => ({ rule, connections })
  const seen = { rule: was.rule, connections: [...was.connections] }
  expect(isSameRule(draft('connections', 'b', 'a'), seen)).toBe(true)
  for (const other of [draft('connections', 'a'), draft('connections', 'a', 'c'), draft('connections', 'a', 'b', 'c'), draft('no_copy', 'a', 'b'), draft(null)]) expect(isSameRule(other, seen)).toBe(false)
  // connections that were ticked before another rule was chosen say nothing
  expect(isSameRule(draft('no_copy', 'a'), draft('no_copy'))).toBe(true)
})
