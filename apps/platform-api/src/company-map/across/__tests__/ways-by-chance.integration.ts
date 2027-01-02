/**
 * ACR-3 (#2458), PRV-6 (#2481): questions by chance whose lines go by a region, a state, a material or a country, over systems into which everybody types: "West", "WEST" and "west " are one line of the
 * answer, also in a list that is cut, and nothing of the others goes missing or stands in a line without a name.
 */
import { chanceTests, postgresShop } from './by-chance.ts'
import { appShop, TWO_APPS } from './chance-apps.ts'

const QUESTIONS = Number(process.env.TEST_CHANCE_QUESTIONS ?? 40)
const three = async () => ({ crm: await postgresShop(), support: await postgresShop(), close: async () => undefined })
chanceTests('three PostgreSQL, whose names are written in several ways', three, QUESTIONS, { odd: 'ways' })
chanceTests('three PostgreSQL, whose names are written in several ways, for somebody who gets only some rows of each', three, QUESTIONS, { odd: 'ways', seesSome: true })
// not each of these systems keeps a blank at the end
for (const [title, open] of TWO_APPS) chanceTests(`${title}, whose names are written in several ways`, open, QUESTIONS, { odd: 'ways', anyBlanks: false })
chanceTests('sap and two PostgreSQL, whose names are written in several ways', async () => ({ crm: appShop('sap'), support: await postgresShop(), close: async () => undefined }), QUESTIONS, { odd: 'ways' })
