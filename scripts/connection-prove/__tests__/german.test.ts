/** A system whose language is German says every no in German (RDY-3): the check goes by the status and the code, never by the words. */
import { copyOf, sayDifference } from '@nexgile/agent-connectors/proof'
import { COPY_RECORDS } from '@nexgile/agent-connectors/proof/copies'
import { afterAll, beforeEach, expect, test } from 'bun:test'
import { COPIES } from '../../../infra/dev/connection-copies/accounts.ts'
import { type Alters, copyWorld } from './copies-world.ts'

const world = await copyWorld()
afterAll(() => world.stop())
beforeEach(() => world.reset())

/** Each sentence of an answer that says no. What has no space in it is a code, a number or an address. */
const inGerman = (value: unknown): unknown => {
  if (typeof value === 'string') return /\w \w/.test(value) ? 'Das geht so nicht: Prüfen Sie Ihre Angaben, „größer“ ist nicht möglich.' : value
  if (Array.isArray(value)) return value.map(inGerman)
  return typeof value === 'object' && value !== null ? Object.fromEntries(Object.entries(value).map(([name, one]) => [name, inGerman(one)])) : value
}
const alters: Alters = async (_, answer) => {
  if (answer.status < 400 || !/json/.test(answer.headers.get('content-type') ?? '')) return answer
  return Response.json(inGerman(await answer.json()), { status: answer.status, headers: { 'accept-language': 'de' } })
}

/** Telegram says every no in English, and only its words tell one from the other: https://core.telegram.org/bots/api#making-requests */
const ONLY_ENGLISH = ['telegram', 'telegram-group']

test.each(Object.keys(COPIES).filter((name) => !ONLY_ENGLISH.includes(name)))('%s', async (name) => {
  const { report } = await (await world.check(name, { copy: copyOf(await COPY_RECORDS[COPIES[name]!.system ?? name]!()), alters })).run()
  expect(report.results.filter(({ state }) => state === 'differs').map(({ name: action, differences }) => `${action}: ${differences.map(sayDifference).join(', ')}`)).toEqual([])
  expect(report.left.filter(({ isForGood }) => !isForGood)).toEqual([])
}, 20_000)
