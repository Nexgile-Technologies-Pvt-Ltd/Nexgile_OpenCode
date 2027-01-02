/** Numbers by chance over three real databases, on the whole way of Cowork (numbers-by-chance.ts). */
import { postgresShop } from './by-chance.ts'
import { numberTests } from './numbers-by-chance.ts'

const NUMBERS = Number(process.env.TEST_CHANCE_QUESTIONS ?? 30)
numberTests('three PostgreSQL', async () => ({ crm: await postgresShop(), support: await postgresShop(), close: async () => undefined }), NUMBERS)
