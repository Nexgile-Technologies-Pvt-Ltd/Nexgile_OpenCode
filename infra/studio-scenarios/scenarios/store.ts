/** The app store (docs/agents/app-store.md): each ready project with its own tests and a real model. */
import { filesOfReady, READY, STORE_AREAS } from '@nexgile/agent-spec/app-store'
import { must, same, short, type Scenario } from '../scenario.ts'
import { textsOf } from '../shelf.ts'
import { needsModel, runTests } from '../tries.ts'

/** These count on their team being better than one agent alone, which few cases cannot show: a person says at a release why it is worth it. */
const TEAM = 'better_than_one_agent'
const AREA_WORDS = { 'customer-service': 'customer service', sales: 'sales', people: 'people', finance: 'finance', it: 'IT', operations: 'operations', legal: 'law' } satisfies Record<(typeof STORE_AREAS)[number], string>

const ready = READY.map(({ id, area, title }, index): Scenario => ({
  id: `STO-${101 + index}`, area: 'store', kind: 'Real model', priority: 'P0',
  title: `Ready project for ${AREA_WORDS[area]}: ${title}`,
  steps: `A new project gets the files of "${title}" from the app store, unchanged. All of its own tests run with DeepSeek, each three times.`,
  expected: 'Every run of every test passes.',
  needs: needsModel,
  async run() {
    const { counts, notPassed, rules } = await runTests(textsOf(await filesOfReady(id)), 'ready')
    same(notPassed, [], 'what did not pass')
    const broken = rules.filter(({ rule, outcome }) => outcome === 'broken' && rule !== TEAM)
    must(broken.length === 0, `rules that are broken: ${short(JSON.stringify(broken))}`)
    return `${counts.runs} of ${counts.runs} runs of ${counts.cases} tests passed`
  },
}))

export default [...ready]
