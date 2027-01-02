/** Questions and numbers by chance of an agent over three PostgreSQL (across-by-chance.ts). */
import { acrossByChance, inShop, numbersByChance } from './across-by-chance.ts'
import { openPostgresAsked } from './asked-read-tests.ts'

const three = async () => { const [crm, erp, support] = await Promise.all([openPostgresAsked(), openPostgresAsked(), openPostgresAsked()]); return { crm: inShop(crm), erp: inShop(erp), support: inShop(support) } }
acrossByChance('three PostgreSQL', three)
acrossByChance('three PostgreSQL, with customers who have an old and a new number', three, { kind: 'moved' })
acrossByChance('three PostgreSQL, with contacts that are a thing and name their customer', three, { kind: 'names' })
acrossByChance('three PostgreSQL with a few rows', three, { isSmall: true })
acrossByChance('three PostgreSQL, with strange values', three, { odd: 'all' })
acrossByChance('three PostgreSQL, with amounts of 14 digits', three, { odd: 'large' })
acrossByChance('three PostgreSQL, with strange days', three, { odd: 'days' })
acrossByChance('three PostgreSQL, with wide numbers', three, { odd: 'wide' })
acrossByChance('three PostgreSQL, with cents and thousands', three, { isKept: true })
acrossByChance('three PostgreSQL, with an exchange rate in each row', three, { isRated: true })
acrossByChance('three PostgreSQL, with customers whom only a match knows', three, { matched: 'erp' })
acrossByChance('three PostgreSQL, with customers whom only a match knows, where the CRM leads', three, { matched: 'crm' })
acrossByChance('three PostgreSQL, with customers whom only a match knows, where Support has no number of the others', three, { matched: 'only' })
numbersByChance('three PostgreSQL', three)
numbersByChance('three PostgreSQL, with cents and thousands', three, { isKept: true })
