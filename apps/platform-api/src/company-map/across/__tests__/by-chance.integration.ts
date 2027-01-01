/** Questions by chance over three real databases, on the whole way of Cowork (by-chance.ts). With a SQL Server: `bun run test:databases sqlserver`. */
import { chanceTests, postgresShop } from './by-chance.ts'

const MANY = process.env.TEST_CHANCE_QUESTIONS
const [QUESTIONS, FEWER] = [Number(MANY ?? 150), Number(MANY ?? 80)]
const three = async () => ({ crm: await postgresShop(), support: await postgresShop(), close: async () => undefined })
chanceTests('three PostgreSQL', three, QUESTIONS)
chanceTests('three PostgreSQL, with customers who have an old and a new number', three, FEWER, { kind: 'moved' })
chanceTests('three PostgreSQL, with contacts that are a thing and name their customer', three, FEWER, { kind: 'names' })
