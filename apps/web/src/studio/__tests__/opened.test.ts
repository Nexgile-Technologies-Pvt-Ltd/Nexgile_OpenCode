/** What is told when somebody else changed the same words meanwhile (#2215). With two people in the browser: apps/web/e2e/studio/same-words.e2e.ts. */
import { describe, expect, test } from 'bun:test'
import { PlatformApiError } from '@nexgile/platform-client'
import { setupI18n } from '@nexgile/shared/i18n'
import { accessProblem } from '../access/access-words'
import { writtenMeanwhile } from '../opened'
import { studioProblem } from '../studio-errors'

const { t } = setupI18n()
const refusal = (now?: unknown, reason = 'changed_meanwhile') => new PlatformApiError({ status: 409, code: 'conflict', message: 'The words of the service', details: { reason, ...(now !== undefined && { now }) } })
const said = (error: unknown) => {
  const { key, values } = studioProblem(error)
  return t(key, values)
}

describe('somebody else changed the same words meanwhile', () => {
  test('the sentence says what stands there now, and what pressing again does', () => {
    expect(said(refusal({ title: 'Bills <b>North</b> 🧾' }))).toBe('Somebody else changed this meanwhile, so nothing was saved. It says “Bills <b>North</b> 🧾” now. Save again to put your words in its place.')
    // long words are cut, and a mark that turns the reading direction is shown as a mark
    expect(said(refusal({ description: 'x'.repeat(500) }))).toContain(`“${'x'.repeat(200)}…”`)
    expect(said(refusal({ title: 'a\u202eb' }))).not.toContain('\u202e')
    // the first one that has words
    expect(said(refusal({ title: '', description: 'Who pays what' }))).toContain('“Who pays what”')
  })

  test('what is no text is not shown: an owner, an empty description, an answer without words', () => {
    for (const now of [{ owner: null }, { owner: { personId: '0190' } }, { description: '' }, {}, undefined]) expect(said(refusal(now))).toBe('Somebody else changed this meanwhile, so nothing was saved. Save again to put yours in its place.')
  })

  test('the page of a group says the same, as a refusal', () => {
    const error = refusal({ name: 'Payables' })
    expect(accessProblem(t, error)).toMatchObject({ key: 'studio.errors.changedMeanwhileTo', values: { words: 'Payables' }, isRefusal: true })
  })

  test('only this refusal is one', () => {
    expect(writtenMeanwhile(refusal({ title: 'B' }))).toEqual({ title: 'B' })
    for (const other of [refusal({ title: 'B' }, 'name_taken'), new Error('x'), null, { code: 'network' }]) expect(writtenMeanwhile(other)).toBeNull()
  })
})
