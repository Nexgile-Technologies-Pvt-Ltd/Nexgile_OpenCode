/** Questions by chance over three real databases, on the whole way of Cowork (by-chance.ts). With a SQL Server: `bun run test:databases sqlserver`. */
import { chanceTests, postgresShop } from './by-chance.ts'

chanceTests('three PostgreSQL', async () => ({ crm: await postgresShop(), support: await postgresShop(), close: async () => undefined }), Number(process.env.TEST_CHANCE_QUESTIONS ?? 150))
