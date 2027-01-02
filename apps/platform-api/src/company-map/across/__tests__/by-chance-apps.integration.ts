/** ACR-3 (#2458), ACR-8 (#2463): questions made by chance over the customers of a system that is no database, the invoices of a PostgreSQL and the tickets of a third source. */
import { DATA_APPS } from '@nexgile/platform-client'
import { chanceTests, postgresShop } from './by-chance.ts'
import { appShop, TWO_APPS } from './chance-apps.ts'
import { numberTests } from './numbers-by-chance.ts'

const QUESTIONS = Number(process.env.TEST_CHANCE_QUESTIONS ?? 40)
for (const [title, open] of TWO_APPS) chanceTests(title, open, QUESTIONS)
for (const system of DATA_APPS) {
  const beside = async () => ({ crm: appShop(system), support: await postgresShop(), close: async () => undefined })
  chanceTests(`${system} and two PostgreSQL`, beside, QUESTIONS)
  chanceTests(`${system} and two PostgreSQL, for somebody who gets only some rows of each`, beside, QUESTIONS, { seesSome: true, hides: true })
  // an amount has two digits there, and a rate more
  numberTests(`${system} and two PostgreSQL`, beside, Math.ceil(QUESTIONS / 2), { ratesAt: 'desk', ignoresCase: system !== 'sap' })
}
