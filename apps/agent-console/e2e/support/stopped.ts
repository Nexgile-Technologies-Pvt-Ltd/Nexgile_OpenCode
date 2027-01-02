/** A stop at which cases wait, and a repaired version that was activated meanwhile (#2215): `stop-for-days.e2e.ts` and `buttons.ts`. Without a model: a version says in its answer which one it is. */
import type { BrowserContext, Page } from '@playwright/test'
import { type Bench, expect } from './bench.ts'

/** Each letter rests for some seconds, so that a stop meets it before its second step, also when this machine has much to do. */
const letter = (id: string, says: string, deadline: string, rests: string) => `id: ${id}
title: ${id === 'letter' ? 'Answer a letter' : 'Answer an urgent letter'}
time_zone: Europe/Berlin
case: { key: "\${input.letter}" }
triggers: [{ id: by-hand, kind: manual }, { id: by-program, kind: api }]
input: { type: object, properties: { letter: { type: string, maxLength: 200 } }, required: [letter] }
output: { answer: "${says}: \${input.letter}" }
steps:
  - { id: first, title: A short rest, kind: wait, for: ${rests} }
  - { id: over, title: Over, kind: end, result: answered }
deadline: ${deadline}
`
const files = (says: string, rests = '8s'): Record<string, string> => ({
  'workflows/letter.yaml': letter('letter', says, '20h', rests),
  'workflows/urgent.yaml': letter('urgent', says, '10s', rests),
  'tests/comes-back.yaml': 'id: comes-back\ntitle: It answers\nworkflow: letter\nmust: true\ninput: { letter: A lamp }\nexpect: { result: answered }\n',
})
export const LETTERS = {
  wrong: files('wrong'),
  repaired: files('repaired'),
  /** What a case has done before the stop does not hold for it. */
  other: files('repaired', '9s'),
}

export interface AtStop {
  page: Page
  /** The name of the package. */
  pkg: string
  stop: string
  /** Those that wait, the oldest first. */
  runs: string[]
  late: string[]
  get(path: string): Promise<any>
  send(method: string, path: string, data: object): Promise<any>
  /** What came of all cases that are done, in the order of their names. */
  answers(): Promise<string[]>
}

export async function atStop(bench: Bench, context: BrowserContext, area: string, { waiting, late = 0, repaired = LETTERS.repaired, name = 'Olga Operator', unique = '', ofRelease = false }: { waiting: number; late?: number; repaired?: Record<string, string>; name?: string; /** Behind the name of each letter. */ unique?: string; /** It holds this version alone, so that others can have stops of their own in the same area. */ ofRelease?: boolean }): Promise<AtStop> {
  await bench.signInAs(context, name, { [area]: ['operator'] })
  const at = `${bench.address}/api/v1/areas/${area}`
  const send: AtStop['send'] = async (method, path, data) => {
    const answer = await context.request.fetch(`${at}/${path}`, { method, headers: { origin: new URL(bench.address).origin }, data })
    if (!answer.ok()) throw new Error(`${method} ${path}: ${answer.status()} ${await answer.text()}`)
    return answer.status() === 204 ? null : answer.json()
  }
  const get: AtStop['get'] = async (path) => {
    const answer = await context.request.get(`${at}/${path}`)
    if (!answer.ok()) throw new Error(`${path}: ${answer.status()} ${await answer.text()}`)
    return answer.json()
  }
  const pkg = `letters${unique.toLowerCase()}`
  await bench.tell('flows', { area, name: pkg, files: LETTERS.wrong })
  const start = async (workflow: string, letters: string[]): Promise<string[]> => {
    // not one after the other, or the first has rested before the last has begun; and not at the same moment, because the oldest stands first
    return Promise.all(letters.map(async (one, n) => {
      await new Promise((resolve) => setTimeout(resolve, n * 60))
      return (await send('POST', `workflows/${workflow}/runs`, { input: { letter: one }, package: pkg })).runId as string
    }))
  }
  const runs = await start('letter', Array.from({ length: waiting }, (_, n) => `Letter ${n + 1}${unique}`))
  const urgent = await start('urgent', Array.from({ length: late }, (_, n) => `Urgent ${n + 1}${unique}`))
  const began = (await get(`runs/${(runs[0] ?? urgent[0])!}`)).release.version
  // each rests already: the stop meets it before its second step
  for (const id of [...runs, ...urgent]) await expect.poll(async () => (await get(`runs/${id}`)).state, { intervals: [50, 100] }).toBe('waiting')
  const what = ofRelease ? { covers: 'release', id: (await get('releases')).releases.find((one: { package: string }) => one.package === pkg).id } : { covers: 'area' }
  const { stop } = await send('POST', 'stops', { ...what, form: 'pause', reason: 'It names a wrong discount.' })
  const cases = async (): Promise<any> => (await get(`stops/${stop.stopId}/cases`)).counts
  await expect.poll(async () => (({ waiting, late }) => ({ waiting, late }))(await cases()), { timeout: 30_000 }).toEqual({ waiting, late })
  await bench.tell('flows', { area, name: pkg, files: repaired })
  const page = await context.newPage()
  page.setDefaultTimeout(15_000)
  return {
    page, pkg, stop: stop.stopId, runs, late: urgent, get, send,
    answers: async () => {
      const all = (await get('runs?last=24h&limit=100')).runs.filter((run: { state: string; package: string }) => run.state === 'done' && run.package === pkg)
      const answers = await Promise.all(all.map(async ({ id }: { id: string }) => (({ release, caseKey }) => `${release.version === began ? 'wrong' : 'repaired'}: ${caseKey}`)(await get(`runs/${id}`))))
      return answers.sort()
    },
  }
}
