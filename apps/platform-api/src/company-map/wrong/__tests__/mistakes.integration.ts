/**
 * DRF-5 (#2450): mistakes that somebody wrote into the map and somebody approved, one after the other, and a person who says that the answer is wrong and what is right. Two real databases, the real way
 * from the answer to the better map, and no model but one that does what each test says.
 */
import { afterAll, beforeAll, beforeEach, expect, test } from 'bun:test'
import type { ModelSays } from '../../../../test/helpers/scripted-chat.ts'
import { ENTRIES, RIGHT, withMap, type WrongWorld, wrongWorld } from './wrong-world.ts'

let w: WrongWorld
beforeAll(async () => { w = await wrongWorld() }, 180_000)
afterAll(async () => { await w?.close() }, 60_000)
beforeEach(async () => { await w.right() }, 30_000)

const SITE = (ENTRIES['object/claim-letter']!.fields as Record<string, object>)
/** The model takes the value of a word out of the map, as it is told there. */
const byWord = (word: string) => (got: { instructions: string }): ModelSays => {
  const value = new RegExp(`'${word}' stands for '([A-Z]+)'`).exec(got.instructions)?.[1] ?? 'nobody says it'
  return { calls: [withMap(`SELECT all_claims FROM claim_letter WHERE site = '${value}'`)] }
}
/** The model joins as the map says that one may. */
const byLink = (got: { instructions: string }): ModelSays => {
  const link = /claim_letter JOIN account ON (claim_letter\.\w+ = account\.account_no)/.exec(got.instructions)?.[1]
  return { calls: [withMap(`SELECT all_claims FROM claim_letter JOIN account ON ${link} WHERE account.region = 'North'`)] }
}
interface Mistake { name: string; key: string; set: Record<string, unknown>; question: string; query: string; does?: (got: { instructions: string }) => ModelSays; right: string; cause: string }
const NUMBER = (id: string) => `SELECT ${id} FROM claim_letter`
const MISTAKES: Mistake[] = [
  { name: 'letters in place of claims', key: 'number/open-claims', set: { formula: 'count()' }, question: 'How many claims are open?', query: NUMBER('open_claims'), right: RIGHT.open, cause: 'meaning' },
  { name: 'claims that we wrote ourselves', key: 'number/open-claims', set: { where: 'is_missing(closed_on)' }, question: 'How many claims are open?', query: NUMBER('open_claims'), right: RIGHT.open, cause: 'rule' },
  { name: 'closed ones too', key: 'number/open-claims', set: { where: 'not is_test' }, question: 'How many claims are open?', query: NUMBER('open_claims'), right: RIGHT.open, cause: 'rule' },
  { name: 'only those of one site', key: 'number/all-claims', set: { where: 'not is_test and site == "HAM"' }, question: 'How many claims do we have?', query: NUMBER('all_claims'), right: RIGHT.claims, cause: 'rule' },
  { name: 'with tax', key: 'number/claim-cost', set: { formula: 'sum(cost_gross)' }, question: 'What did claims cost us?', query: NUMBER('claim_cost'), right: RIGHT.cost, cause: 'meaning' },
  { name: 'cents', key: 'number/claim-cost', set: { formula: 'sum(cost) / 100' }, question: 'What did claims cost us?', query: NUMBER('claim_cost'), right: RIGHT.cost, cause: 'meaning' },
  { name: 'the share of the others', key: 'number/share-closed', set: { formula: '100 * count(is_missing(closed_on)) / count()' }, question: 'How many per cent are closed?', query: NUMBER('share_closed'), right: RIGHT.closed, cause: 'rule' },
  { name: 'the day on which somebody read it', key: 'number/claim-cost', set: { day: 'read_on' }, question: 'What did the claims of November cost us?', query: `SELECT claim_cost FROM claim_letter WHERE during('2026-11')`, right: RIGHT.costInNovember, cause: 'meaning' },
  { name: 'the word of the other site', key: 'object/claim-letter', set: { fields: { ...SITE, site: { ...SITE.site, value_words: [{ word: 'Hamburg', values: ['LYS'] }, { word: 'Lyon', values: ['HAM'] }] } } }, question: 'How many claims has Hamburg?', query: '', does: byWord('Hamburg'), right: RIGHT.ofHamburg, cause: 'meaning' },
  { name: 'the customer of somebody else', key: 'link/letter-account', set: { from: { object: 'claim-letter', fields: ['other_no'] } }, question: 'How many claims came from the region North?', query: '', does: byLink, right: RIGHT.ofNorth, cause: 'link' },
]

for (const { name, key, set, question, query, does, right, cause } of MISTAKES) {
  test(`${name}: the map is put right, and the same question gives the right answer`, async () => {
    w.answers({ [question]: does ?? [withMap(query)] })
    expect((await w.ask(question)).card?.value).toBe(right)
    await w.plant(key, set)
    const wrong = await w.ask(question)
    expect(wrong.card?.value).not.toBe(right)
    const asked = w.model.asked.length

    const said = await w.said(wrong.id, { right })
    expect(said).toMatchObject({ state: 'looking', right: { is: right, row: null }, question })
    expect(await w.work()).toEqual(['found'])
    // a program found it: only what words mean needs a model that reads them
    expect(w.model.asked.length - asked <= (does ? 2 : 0)).toBe(true)
    const found = await w.wrong(said.wrongId)
    expect(found).toMatchObject({ state: 'found', cause, change: { fits: true }, may: { propose: true, refuse: true } })
    expect(found.change!.entries.map((one) => `${one.kind}/${one.id}`)).toEqual([key])

    // nothing counts before somebody approves it, and that is somebody else than who said it
    expect((await w.ask(question)).card?.value).not.toBe(right)
    expect(await w.propose(said.wrongId)).toMatchObject({ state: 'in_map' })
    const entry = await w.map(w.admin, 'GET', `/entries/${key}`)
    const [proposal] = entry.proposals
    expect(entry.proposals).toHaveLength(1)
    await w.map(w.editor, 'POST', `/entries/${key}`, { decision: 'take', proposal: proposal.digest, revision: entry.revision })
    await w.approve(key)
    expect(await w.clock()).toMatchObject({ settled: 1 })
    expect((await w.saids())[0]).toMatchObject({ state: 'better', cause })
    expect((await w.ask(question)).card?.value).toBe(right)
  }, 60_000)
}
