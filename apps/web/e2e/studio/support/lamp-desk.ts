/**
 * What Studio's assistant drafts for the shop for lamps of company G (END-1, #2211). The package lies in infra/acceptance/lamp-shop, as it is at the end of the walk. The assistant makes
 * the agent for the website first. What reaches Excel and Google Docs, and a skill, a person takes out of the lists of Studio, and then the assistant makes the agent for the desk with them.
 */
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { FakeResponder } from '../../../../electron/e2e/support/fake-llm-server.ts'
import { REPOSITORY } from '../../../../agent-console/e2e/support/company.ts'
import { assistant, propose } from './assistant.ts'

const FOLDER = join(REPOSITORY, 'infra/acceptance/lamp-shop')
const PATHS = readdirSync(FOLDER, { recursive: true, withFileTypes: true }).filter((one) => one.isFile()).map((one) => join(one.parentPath, one.name).slice(FOLDER.length + 1)).toSorted()
/** Nobody has approved what an assistant has written. */
const textOf = (path: string): string => readFileSync(join(FOLDER, path), 'utf8').replace(/^state: approved$/m, 'state: draft')

/** What a person takes from the pages "Ready connections" and "Ready skills". */
export const TAKEN = { rows: 'Returns list', insert: 'Add to minutes', find: 'Find in minutes', skill: 'letters-to-customers' } as const
const OF_THE_DESK = /^(?:agents\/desk|documents\/(?:handbook|goodwill)|ontology\/objects\/minutes|ontology\/reads\/(?:search-answers|get-order-at-desk|returns-list|find-in-minutes)|ontology\/actions\/|tests\/(?:what-came-broken|returns-as-a-chart|into-the-minutes)|skills\/)/

/** The connections and the policy grow with the second agent. */
function beforeTheDesk(path: string, text: string): string {
  if (path === 'connections.yaml') return text.slice(0, text.indexOf('  answers:\n'))
  if (path.startsWith('policies/')) return text.slice(0, text.indexOf('// The agent of the desk'))
  return text
}

export const WORDS = {
  en: {
    project: 'Help for our customers',
    first: 'We sell lamps. Customers ask on our website where their order is, how to change a bulb and how to send a lamp back. Build an agent that answers them, and hands over to a person when they want one.',
    firstBuilt: 'The draft has an agent for your website. It looks into your help pages, and shows an order only to whoever proves that it is theirs.',
    second: 'Now our desk needs an agent, too. It finds answers in the help pages, the handbook and what we may give away, shows what came back as a chart, and writes into our minutes.',
    secondBuilt: 'The draft has a second agent for your desk. It writes into the minutes only after the yes of the person.',
  },
  de: {
    project: 'Hilfe für unsere Kunden',
    first: 'Wir verkaufen Lampen. Kunden fragen auf unserer Website, wo ihre Bestellung ist, wie man eine Birne wechselt und wie man eine Lampe zurückschickt. Baue einen Agenten, der ihnen antwortet und an einen Menschen übergibt, wenn sie einen wollen.',
    firstBuilt: 'Der Entwurf hat einen Agenten für Ihre Website. Er sieht in Ihren Hilfeseiten nach und zeigt eine Bestellung nur dem, der nachweist, dass es seine ist.',
    second: 'Jetzt braucht auch unsere Hilfe einen Agenten. Er findet Antworten in den Hilfeseiten, im Handbuch und in dem, was wir verschenken dürfen, zeigt als Diagramm, was zurückkam, und schreibt in unser Protokoll.',
    secondBuilt: 'Der Entwurf hat einen zweiten Agenten für Ihre Hilfe. Er schreibt erst nach dem Ja der Person in das Protokoll.',
  },
} as const
export type Language = keyof typeof WORDS

export function lampAssistant(language: Language): FakeResponder {
  const words = WORDS[language]
  const files = (paths: string[], change = (_: string, text: string) => text) => paths.map((path) => ({ path, content: change(path, textOf(path)) }))
  return assistant({
    [words.first]: [propose(words.firstBuilt, files(PATHS.filter((path) => !OF_THE_DESK.test(path)), beforeTheDesk)), { content: words.firstBuilt }],
    [words.second]: [
      propose(words.secondBuilt, files(PATHS.filter((path) => (OF_THE_DESK.test(path) && !path.startsWith('skills/')) || path === 'connections.yaml' || path.startsWith('policies/')))),
      { content: words.secondBuilt },
    ],
  })
}
