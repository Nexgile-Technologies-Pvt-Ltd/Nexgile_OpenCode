import { describe, expect, test } from 'bun:test'
import type { OtherPackage } from '@nexgile/agent-spec/others'
import type { Json } from '@nexgile/agent-spec/schema'
import { choicesOf, choose, fitOf, newestIn, offersOf, releasesWith, type Fields } from '../others'

const shape = (names: string[], required = names) => ({ type: 'object', properties: Object.fromEntries(names.map((name) => [name, { type: 'string', maxLength: 40 }])), required })
type Offers = OtherPackage['releases'][number]['offers']
const offer = (id: string, input: string[], more: object = {}, kind = 'workflow') => ({ kind, id, title: `Title of ${id}`, expects: { input: shape(input), output: shape(['onAccount']), ...more } })
const credit = (...releases: [version: string, offers: object[]][]): OtherPackage => ({ name: 'credit-check', title: 'Credit check', releases: releases.map(([version, offers]) => ({ version, offers: offers as Offers })) })

const check = offer('check-customer', ['customerId', 'amount'])
const three = credit(['3.2.0', [check]], ['3.1.0', [check]], ['2.4.0', [offer('check-customer', ['customerId'])]])
const step = (fields: Fields = {}): Fields => ({ id: 'check', title: 'Check the customer', kind: 'workflow', ...fields })
const called = (other: OtherPackage, fields: Fields = {}, more = {}): Fields => ({ ...step(fields), ...choose('workflow', step(fields), other, more) })

describe('a choice', () => {
  test('of a project with one flow says everything: the flow, the newest release and later ones that keep its promises, and what it wants and gives', () => {
    expect(choose('workflow', step(), three)).toEqual({ package: 'credit-check', release: '^3.2.0', workflow: 'check-customer', expects: check.expects as unknown as Json })
  })

  test('of a project with several flows waits for the flow, and keeps the one that has the same name', () => {
    const two = credit(['1.0.0', [check, offer('close', ['customerId'])]])
    expect(choose('workflow', step(), two)).toEqual({ package: 'credit-check', release: '^1.0.0', workflow: undefined, expects: undefined })
    expect(choose('workflow', step(), two, { id: 'close' })).toMatchObject({ workflow: 'close', expects: { input: shape(['customerId']) } })
    expect(choose('workflow', step({ workflow: 'close' }), two)).toMatchObject({ workflow: 'close' })
  })

  test('keeps what the other flow knows too, and takes out the rest', () => {
    const now = step({ with: { customerId: '${input.customerId}', note: 'x' } })
    expect(choose('workflow', now, three).with).toEqual({ customerId: '${input.customerId}' })
    expect(choose('workflow', now, credit(['1.0.0', [offer('nothing', [])]])).with).toBeUndefined()
    expect('with' in choose('workflow', step(), three)).toBe(false)
  })

  test('of a release says what that one wants', () => {
    expect(choose('workflow', step(), three, { id: 'check-customer', release: '2.4.0' })).toMatchObject({ release: '2.4.0', expects: { input: shape(['customerId']) } })
    // a range that no release is in leaves the words of the newest one
    expect(choose('workflow', step(), three, { id: 'check-customer', release: '^9.0' })).toMatchObject({ release: '^9.0', expects: check.expects })
  })

  test('of this project takes all of it out', () => {
    expect(choose('workflow', called(three, { with: { customerId: 'x' } }), undefined)).toEqual({ package: undefined, release: undefined, workflow: undefined, expects: undefined, with: undefined })
  })

  test('of an agent takes out what it would have handed over: it has rights of its own', () => {
    const agents = credit(['3.2.0', [check, offer('clerk', ['question'], {}, 'agent')]])
    expect(choose('agent', { agent: 'own-clerk', hands_over: ['order'] }, agents)).toEqual({ package: 'credit-check', release: '^3.2.0', agent: 'clerk', expects: offer('clerk', ['question']).expects as unknown as Json, hands_over: undefined })
    expect(offersOf(agents, 'agent').map(({ id }) => id)).toEqual(['clerk'])
  })
})

describe('the releases', () => {
  const { releases } = three
  test('the newest first with later ones, then each one alone', () => {
    expect(choicesOf(releases, '^3.2.0')).toEqual([
      { value: '^3.2.0', version: '3.2.0', is: 'newest' }, { value: '3.2.0', version: '3.2.0', is: 'exact' }, { value: '3.1.0', version: '3.1.0', is: 'exact' }, { value: '2.4.0', version: '2.4.0', is: 'exact' },
    ])
  })
  test('what stands in the file is always one of them, however it was written', () => {
    for (const range of ['^3.2', '^3', '~3.2', '^3.1.0', '3.2.0', '2.4.0', '^2.1']) expect(choicesOf(releases, range).filter(({ value }) => value === range)).toHaveLength(1)
    expect(choicesOf(releases, '^2.1').slice(0, 2)).toEqual([{ value: '^3.2.0', version: '3.2.0', is: 'newest' }, { value: '^2.1', version: '2.4.0', is: 'range' }])
  })
  test('each value stands there once, also for a draft', () => {
    const drafts = credit(['4.0.0-draft.1', [check]], ['3.2.0', [check]]).releases
    for (const range of ['4.0.0-draft.1', '^3.2', '3.2.0', '^9.0']) {
      const values = choicesOf(drafts, range).map(({ value }) => value)
      expect(new Set(values).size).toBe(values.length)
    }
    expect(choicesOf([], '^3.2')).toEqual([])
  })
  test('one that offers the flow no more is none of them', () => {
    const closed = credit(['4.0.0', []], ['3.2.0', [check]])
    expect(releasesWith(closed, 'workflow', 'check-customer').map(({ version }) => version)).toEqual(['3.2.0'])
    expect(newestIn(closed.releases, '^3')?.version).toBe('3.2.0')
  })
})

describe('whether it fits', () => {
  const fit = (now: Fields, other: OtherPackage | undefined = three) => fitOf('workflow', now, 'new-offer', other)
  test('what was just chosen does', () => expect(fit(called(three))).toEqual({ state: 'fits', version: '3.2.0' }))

  test('also when the fields stand in another order', () => {
    const now = called(three)
    const { input, output } = now.expects as { input: Json; output: Json }
    expect(fit({ ...now, expects: { output, input } }).state).toBe('fits')
  })

  test('a release that wants more is a misfit, and says why', () => {
    const now = called(three, {}, { id: 'check-customer', release: '2.4.0' })
    const found = fit({ ...now, release: '^3.2' })
    expect(found).toMatchObject({ state: 'misfit', version: '3.2.0' })
    expect((found as { message: string }).message).toContain('amount')
  })

  test('one that changes something needs a word about it', () => {
    const changes = credit(['3.2.0', [offer('check-customer', ['customerId', 'amount'], { changes: true })]])
    expect(fit(called(three), changes)).toMatchObject({ state: 'misfit', message: expect.stringContaining('may change something') })
    expect(fit(called(changes), changes).state).toBe('fits')
  })

  test('one that gives more than is used can be called, and the page says that there is more', () => {
    const more = credit(['3.3.0', [{ ...check, expects: { ...check.expects, output: shape(['onAccount', 'limit']) } }]])
    expect(fit(called(three), more)).toEqual({ state: 'differs', version: '3.3.0' })
  })

  test('what is not open, not there or in no release is told apart', () => {
    const now = called(three)
    expect(fitOf('workflow', now, 'new-offer', undefined)).toEqual({ state: 'no_project' })
    expect(fit(now, credit())).toEqual({ state: 'no_project' })
    expect(fit(now, credit(['3.2.0', []]))).toEqual({ state: 'not_open' })
    expect(fit({ ...now, release: '^9.0' })).toEqual({ state: 'no_release' })
  })

  test('a newer release that is shut for this project is named, unless the range leaves it out', () => {
    const now = called(three)
    const shut = credit(['3.3.0', [offer('other', [])]], ['3.2.0', [check]])
    expect(fit({ ...now, release: '^3.2' }, shut)).toEqual({ state: 'shut_later', version: '3.2.0', shut: '3.3.0' })
    expect(fit({ ...now, release: '3.2.0' }, shut)).toEqual({ state: 'fits', version: '3.2.0' })
  })

  test('half a file says nothing wrong', () => {
    const now = called(three)
    for (const expects of [undefined, null, 'x', {}, { input: 3 }, []] as Json[]) expect(fit({ ...now, expects })).toEqual({ state: 'differs', version: '3.2.0' })
    for (const release of [undefined, 3, '', '^', 'x', '^x.y'] as Json[]) expect(['no_release', 'fits']).toContain(fit({ ...now, release }).state)
  })
})
