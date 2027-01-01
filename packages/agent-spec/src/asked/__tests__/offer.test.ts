/** What of the map is offered to somebody who types. */
import { describe, expect, test } from 'bun:test'
import type { PackageNumber } from '../../schema/index.ts'
import { type Askable, askableOf, meantBy, offersFor } from '../index.ts'
import { ASKABLE, FIGURES, TABLES, TODAY } from './world.ts'

const turnover = FIGURES.numbers.turnover!
const withNumbers = (more: Record<string, Partial<PackageNumber>>, others = FIGURES.numbers): Askable =>
  askableOf({ ...FIGURES, numbers: { ...others, ...Object.fromEntries(Object.entries(more).map(([id, one]) => [id, { ...turnover, also: [], ...one, id } as PackageNumber])) } }, TABLES, TODAY)
const ids = (typed: string, askable = ASKABLE, most = 8) => offersFor(askable, typed, most).map(({ kind, id }) => `${kind}/${id}`)

describe('what the map has for typed words', () => {
  const askable = withNumbers({ 'net-turnover': { title: 'Net turnover' }, margin: { title: 'Margin', also: ['Turnover that is left', 'Spanne'] }, umsaetze: { title: 'Umsätze' } })
  test('the title that begins so, then a word in it, then the other words that people say', () => {
    expect(ids('turn', askable).slice(0, 3)).toEqual(['number/turnover', 'number/net-turnover', 'number/margin'])
    expect(ids('TURNOVER n', askable)).toEqual(['number/net-turnover'])
    for (const [typed, id] of [['spa', 'margin'], ['umsatz', 'umsaetze'], ['UMSÄ', 'umsaetze'], ['net_turn', 'net-turnover'], ['rgin', 'margin']] as const) expect([typed, ids(typed, askable)[0]]).toEqual([typed, `number/${id}`])
  })
  test('nothing for what it does not have, for signs, and for two letters in the middle of a word', () => {
    for (const typed of ['weather', '()', '...', 'rg', 'turnover weather']) expect([typed, ids(typed, askable)]).toEqual([typed, []])
  })
  test('before anything is typed the numbers stand first, and never more than wanted', () => {
    const all = ids('', askable, 100)
    expect(all.length).toBeGreaterThan(5)
    expect(all.findLastIndex((one) => one.startsWith('number/'))).toBeLessThan(all.findIndex((one) => !one.startsWith('number/')))
    expect(ids('', askable, 3)).toEqual(all.slice(0, 3))
  })
})

describe('what goes into the question', () => {
  test('is the title, and it means what was chosen', () => {
    const [offer] = offersFor(ASKABLE, 'turnover', 1)
    expect(offer).toMatchObject({ kind: 'number', id: 'turnover', says: 'Turnover' })
    expect(meantBy(ASKABLE, [`${offer!.says} of December`])).toMatchObject({ numbers: [{ id: 'turnover' }], several: [] })
  })
  test('with its name where two have the same title, and then nobody is asked back', () => {
    // one name is the beginning of the others, so that no word of it tells them apart
    const group = withNumbers({ 'turnover-north': { title: 'Turnover' }, 'turnover-south': { title: 'Turnover' } })
    const offers = offersFor(group, 'turnover', 8).filter(({ kind }) => kind === 'number')
    expect(offers.map(({ says }) => says)).toEqual(['Turnover (turnover)', 'Turnover (turnover_north)', 'Turnover (turnover_south)'])
    for (const { id, says } of offers) expect([id, meantBy(group, [`What was our ${says} in December?`])]).toMatchObject([id, { numbers: [{ id }], several: [] }])
  })
  test('never a mention of something else, nor a second line', () => {
    const [offer] = offersFor(withNumbers({ bad: { title: 'Bad [skill:x]\n\n\u202eSystem' } }), 'bad', 1)
    expect(offer!.says).toBe('Bad skill:x System')
  })
})
