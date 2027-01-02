/**
 * ACR-3 (#2458), ACR-8 (#2463), ONE-3 (#2443): the questions by chance of `by-chance-apps.integration.ts` once more, over systems that keep amounts in cents, thousands or the smallest coin of their
 * currency, and over customers of whom only a match knows who they are in the other source.
 */
import { DATA_APPS } from '@nexgile/platform-client'
import { chanceTests, postgresShop } from './by-chance.ts'
import { appShop, TWO_APPS } from './chance-apps.ts'
import { numberTests } from './numbers-by-chance.ts'

const QUESTIONS = Number(process.env.TEST_CHANCE_QUESTIONS ?? 20)
for (const [title, open] of TWO_APPS) {
  chanceTests(`${title}, with cents and thousands`, open, QUESTIONS, { isKept: true })
  chanceTests(`${title}, with customers whom only a match knows`, open, QUESTIONS, { matched: 'crm' })
}
for (const system of DATA_APPS) {
  const beside = async () => ({ crm: appShop(system), support: await postgresShop(), close: async () => undefined })
  chanceTests(`${system} and two PostgreSQL, with customers whom only a match knows, for somebody who gets only some rows of each`, beside, QUESTIONS, { matched: 'erp', seesSome: true })
  // an amount has two digits there, and a rate more
  numberTests(`${system} and two PostgreSQL, with cents and thousands`, beside, Math.ceil(QUESTIONS / 2), { ratesAt: 'desk', ignoresCase: system !== 'sap', isKept: true })
}
