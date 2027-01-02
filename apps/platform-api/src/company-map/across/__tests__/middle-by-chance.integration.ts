/** PRV-6 (#2481): the middle one by chance over databases and over apps. What is asked and what is right stands in middle-by-chance.ts. */
import { postgresShop } from './by-chance.ts'
import { TWO_APPS } from './chance-apps.ts'
import { middleTests } from './middle-by-chance.ts'

middleTests('three PostgreSQL', async () => ({ crm: await postgresShop(), support: await postgresShop(), close: async () => undefined }))
for (const [title, open] of TWO_APPS) middleTests(title, open)
