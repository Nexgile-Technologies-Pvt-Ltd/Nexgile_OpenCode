/** ACR-3 (#2458): the questions by chance over two systems that are no databases and a PostgreSQL, with values on which programs stumble. */
import { chanceTests } from './by-chance.ts'
import { TWO_APPS } from './chance-apps.ts'

const QUESTIONS = Number(process.env.TEST_CHANCE_QUESTIONS ?? 40)
for (const [title, open] of TWO_APPS) {
  chanceTests(`${title}, with strange values`, open, QUESTIONS, { odd: 'plain' })
  chanceTests(`${title}, with amounts of 14 digits`, open, QUESTIONS, { odd: 'large' })
  chanceTests(`${title}, with strange days`, open, QUESTIONS, { odd: 'days' })
}
