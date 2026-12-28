/**
 * CWK-7: "Models for hard and for simple work" on the organisation's AI page (`ModelWordsPanel.tsx`): what an admin chooses from, the start
 * while nobody chose, a model that is gone, two admins at once, and what everybody else reads. Saving it: `specs-model-words.e2e.ts`.
 */
import { describe, expect, test } from 'bun:test'
import type { ModelsBehindWords, OrgModelWords } from '@nexgile/platform-client'
import { render, textOf } from '../../specs/__tests__/fixtures'
import { formOf, groupsOf, isOffered, isToSave, mergedForm, modelOfValue, refusedWords, valueOf } from '../model-words-model'
import { ModelWordsView, type ModelWordsViewProps } from '../ModelWordsPanel'

const of = (model: string, connection = 'team') => ({ connection, model })
const CHOSEN: ModelsBehindWords = { recommended: of('gpt-5.5'), strong: of('gpt-5.5-pro'), quick: of('meta/llama-4-scout', 'own') }
const stored = (over: Partial<OrgModelWords> = {}): OrgModelWords => ({
  chosen: CHOSEN,
  suggested: { ...CHOSEN, quick: of('gpt-5.5-mini') },
  gone: [],
  standIns: {},
  models: [...['gpt-5.5', 'gpt-5.5-mini', 'gpt-5.5-pro'].map((model) => ({ ...of(model), connectionName: 'Team key' })), { ...of('meta/llama-4-scout', 'own'), connectionName: 'Our server' }],
  mayChange: true,
  version: 3,
  updatedAt: '2026-12-28T10:00:00.000Z',
  ...over,
})
const view = (over: Partial<ModelWordsViewProps> = {}) => {
  const now = over.stored ?? stored()
  return render(<ModelWordsView stored={now} form={formOf(now)} busy={false} done={null} problem={null} refused={[]} onChange={() => {}} onSave={() => {}} onReload={() => {}} {...over} />)
}
const chosenIn = (html: string) => [...html.matchAll(/<option value="([^"]*)" selected="">/g)].map((m) => m[1])

describe('the models behind the words', () => {
  test('an admin chooses for each word from the models of every connection; each list is described', () => {
    const html = view()
    expect(chosenIn(html)).toEqual(['team/gpt-5.5', 'team/gpt-5.5-pro', 'own/meta/llama-4-scout'])
    expect([...html.matchAll(/<optgroup label="([^"]*)"/g)].map((m) => m[1])).toEqual(['Team key', 'Our server', 'Team key', 'Our server', 'Team key', 'Our server'])
    const lists = [...html.matchAll(/<select id="([^"]+)"[^>]*aria-describedby="([^"]+)"/g)]
    expect(lists).toHaveLength(3)
    for (const [, id, described] of lists) {
      expect(html).toContain(`for="${id}"`)
      expect(html).toContain(`id="${described}"`)
    }
    expect(textOf(html)).toContain('For building and checking: your most able model.')
    // Nothing to save, and the way back
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*data-model-words-save=""/)
    expect(textOf(html)).toContain('Remove the choice')
  })

  test('while nobody chose: a start that can be used as it is, and that nothing has changed', () => {
    const open = stored({ chosen: null, version: 0, updatedAt: null })
    const html = view({ stored: open })
    expect(html).toContain('data-model-words="open"')
    expect(chosenIn(html)).toEqual(['team/gpt-5.5', 'team/gpt-5.5-pro', 'team/gpt-5.5-mini'])
    expect(textOf(html)).toContain('Nothing is set yet, so all work runs on the same model as until now.')
    expect(textOf(html)).toContain('Use these models')
    expect(html).not.toMatch(/<button[^>]*disabled=""/)
    expect(textOf(html)).not.toContain('Remove the choice')
  })

  test('a model that is gone stays in its list, marked, with the one that does its work now', () => {
    const gone = stored({ gone: ['quick'], standIns: { quick: of('gpt-5.5-mini') }, models: stored().models.slice(0, 3) })
    const html = view({ stored: gone })
    expect(textOf(html)).toContain('meta/llama-4-scout (no longer offered)')
    expect(textOf(html)).toContain('This model is no longer offered. gpt-5.5-mini does its work now.')
    expect(html.match(/data-model-word-gone/g)).toHaveLength(1)
    // Another choice, not saved yet: the sentence is about the one before
    expect(view({ stored: gone, form: { ...CHOSEN, quick: of('gpt-5.5-mini') } })).not.toContain('data-model-word-gone')
    expect(textOf(view({ stored: { ...gone, standIns: {} } }))).toContain('and no other one is')
  })

  test('what the platform refused is said at its word; somebody else changed it: what they chose is one press away', () => {
    const html = view({ refused: ['strong'], problem: { key: 'web.settings.ai.checkFields' } })
    expect(html.match(/aria-invalid="true"/g)).toHaveLength(1)
    expect(textOf(html)).toContain('This model is no longer offered. Choose another one.')
    const both = view({ problem: { key: 'web.settings.ai.changedElsewhere', conflict: true } })
    expect(both).toContain('role="alert"')
    expect(textOf(both)).toContain('Someone else changed these settings.')
  })

  test('while it is stored nothing can be pressed; then it says from when it holds', () => {
    expect(view({ busy: true, form: { ...CHOSEN, quick: of('gpt-5.5') } }).match(/disabled=""/g)!.length).toBeGreaterThanOrEqual(5)
    expect(textOf(view({ done: 'saved' }))).toContain('Saved. It holds from the next run on.')
    expect(textOf(view({ stored: stored({ chosen: null }), done: 'takenBack' }))).toContain('Removed. All work runs on the same model as before.')
    // Something was changed after it was saved
    expect(textOf(view({ done: 'saved', form: { ...CHOSEN, quick: of('gpt-5.5') } }))).not.toContain('Saved.')
  })

  test('everybody else reads it, with who may change it; one model or none is said without a list', () => {
    const read = view({ stored: stored({ mayChange: false }) })
    expect(read).not.toMatch(/<select|<button|<form/)
    expect(textOf(read)).toContain('gpt-5.5-pro, Team key')
    expect(textOf(read)).toContain('Only owners and admins can change this.')
    expect(textOf(view({ stored: stored({ mayChange: false, chosen: null }) }))).toContain('Strong and Quick would take the models above')
    const only = of('gpt-5.5')
    const one = view({ stored: stored({ chosen: null, suggested: { recommended: only, strong: only, quick: only }, models: [{ ...only, connectionName: 'Team key' }] }) })
    expect(one).not.toMatch(/<select|<button/)
    expect(textOf(one)).toContain('Your connections offer one model, so all three words mean this one')
    expect(textOf(view({ stored: stored({ chosen: null, suggested: null, models: [] }) }))).toContain('No shared connection has a model yet.')
  })
})

describe('the form as data', () => {
  test('a model with a slash in its name keeps it', () => {
    expect(modelOfValue(valueOf(of('meta/llama-4-scout', 'own')))).toEqual(of('meta/llama-4-scout', 'own'))
    expect(groupsOf(stored().models).map(({ name, models }) => [name, models.length])).toEqual([['Team key', 3], ['Our server', 1]])
    expect(isOffered(of('gpt-5.5', 'own'), stored().models)).toBe(false)
  })

  test('there is something to save after a change, and for a start that nobody saved', () => {
    expect(isToSave(CHOSEN, stored())).toBe(false)
    expect(isToSave({ ...CHOSEN, quick: of('gpt-5.5') }, stored())).toBe(true)
    expect(isToSave(CHOSEN, { chosen: null })).toBe(true)
    expect(isToSave(null, { chosen: null })).toBe(false)
  })

  test('after another admin changed it: their words come, and what this person changed stays', () => {
    const before = stored()
    const theirs = stored({ chosen: { ...CHOSEN, strong: of('gpt-5.5') }, version: 4 })
    expect(mergedForm({ ...CHOSEN, quick: of('gpt-5.5-mini') }, before, theirs)).toEqual({ recommended: of('gpt-5.5'), strong: of('gpt-5.5'), quick: of('gpt-5.5-mini') })
    expect(mergedForm(CHOSEN, before, stored({ chosen: null, suggested: null }))).toBeNull()
    expect(mergedForm(null, stored({ chosen: null, suggested: null }), theirs)).toEqual(theirs.chosen)
  })

  test('the words of a refusal', () => {
    expect(refusedWords({ details: [{ path: 'body.models.quick', message: 'web.settings.ai.words.notOffered' }, { path: 'body.models.strong' }] })).toEqual(['strong', 'quick'])
    for (const none of [null, {}, { details: 'x' }, { details: [null, { path: 'body.expectedVersion' }] }]) expect(refusedWords(none)).toEqual([])
  })
})
