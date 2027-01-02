/**
 * ONE-3 (#2443), ACR-8 (#2463): the questions by chance of `by-chance-apps.integration.ts` once more, over systems whose amounts are in several currencies, each with the exchange rate of its own row. The
 * truth is a company that has written everything in euros.
 */
import { DATA_APPS } from '@nexgile/platform-client'
import { chanceTests, postgresShop } from './by-chance.ts'
import { appShop, TWO_APPS } from './chance-apps.ts'

const QUESTIONS = Number(process.env.TEST_CHANCE_QUESTIONS ?? 20)
for (const [title, open] of TWO_APPS) chanceTests(`${title}, with an exchange rate in each row`, open, QUESTIONS, { isRated: true })
for (const system of DATA_APPS) {
  const beside = async () => ({ crm: appShop(system), support: await postgresShop(), close: async () => undefined })
  chanceTests(`${system} and two PostgreSQL, with an exchange rate in each row, for somebody who gets only some rows of each`, beside, QUESTIONS, { isRated: true, seesSome: true })
}
