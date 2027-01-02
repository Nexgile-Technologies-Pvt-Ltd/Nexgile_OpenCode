/** Questions by chance over three real databases, on the whole way of Cowork (by-chance.ts). With a SQL Server: `bun run test:databases sqlserver`. */
import { chanceTests, postgresShop } from './by-chance.ts'

const MANY = process.env.TEST_CHANCE_QUESTIONS
const [QUESTIONS, FEWER] = [Number(MANY ?? 150), Number(MANY ?? 80)]
const three = async () => ({ crm: await postgresShop(), support: await postgresShop(), close: async () => undefined })
chanceTests('three PostgreSQL', three, QUESTIONS, { hides: true })
chanceTests('three PostgreSQL, with customers who have an old and a new number', three, FEWER, { kind: 'moved' })
chanceTests('three PostgreSQL, with contacts that are a thing and name their customer', three, FEWER, { kind: 'names' })
// none of their own clocks is put back on a day of this company, so each written time means one moment
chanceTests('three PostgreSQL, of which two write their times by the clock of a city', async () => ({ crm: await postgresShop('Australia/Sydney'), support: await postgresShop('Asia/Kolkata'), close: async () => undefined }), FEWER)
// as older systems are kept
chanceTests('three PostgreSQL, of which two are not kept in UTF-8', async () => ({ crm: await postgresShop(undefined, 'WIN1252'), support: await postgresShop(undefined, 'LATIN1'), close: async () => undefined }), FEWER)
chanceTests('three PostgreSQL, whose tables have no row, one, or a few', three, FEWER, { isSmall: true })
chanceTests('three PostgreSQL, for somebody who gets only some rows of each', three, FEWER, { seesSome: true, hides: true })
chanceTests('three PostgreSQL, with customers who have an old and a new number, for somebody who gets only some rows of each', three, FEWER, { kind: 'moved', seesSome: true })
chanceTests('three PostgreSQL, with contacts that are a thing and name their customer, for somebody who gets only some rows of each', three, FEWER, { kind: 'names', seesSome: true })
chanceTests('three PostgreSQL, with strange values', three, FEWER, { odd: 'all' })
chanceTests('three PostgreSQL, with amounts of 14 digits', three, FEWER, { odd: 'large' })
chanceTests('three PostgreSQL, with strange days', three, FEWER, { odd: 'days' })
chanceTests('three PostgreSQL, with wide numbers', three, FEWER, { odd: 'wide' })
chanceTests('three PostgreSQL, with cents and thousands', three, FEWER, { isKept: true, seesSome: true, hides: true })
chanceTests('three PostgreSQL, with an exchange rate in each row', three, FEWER, { isRated: true, seesSome: true })
chanceTests('three PostgreSQL, with customers whom only a match knows, where the CRM leads', three, FEWER, { matched: 'crm' })
chanceTests('three PostgreSQL, with customers whom only a match knows, where Support has no number of the others', three, FEWER, { matched: 'only' })
chanceTests('three PostgreSQL, with customers whom only a match knows, for somebody who gets only some rows of each', three, FEWER, { matched: 'erp', seesSome: true })
