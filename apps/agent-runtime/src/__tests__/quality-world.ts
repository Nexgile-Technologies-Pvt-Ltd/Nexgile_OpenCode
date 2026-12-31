/**
 * An agent that answers letters, its judges, and time that goes by as a test wants it (QUA-2). Both models are made up and answer over HTTP, so
 * that a program of its own process reaches them too. The agent writes what its instructions say, so a release can make it worse.
 */
import type { Clock } from '@nexgile/agent-runtime/contracts'
import { startScriptedModel } from '../package-tests/__tests__/scripted-model.ts'
import type { Program } from '../program.ts'
import type { Settings } from '../settings.ts'
import { addPerson, call, type TestCaller } from './callers.ts'
import { installedRelease } from './installed-release.ts'
import { type TestInstallation, withFeatures } from './test-program.ts'
import { until } from './test-runs.ts'

/** The time of this machine, `ahead` of it by as much as a test says. Whoever waits hears of it at once. */
export class MovedClock implements Clock {
  private readonly waits = new Set<() => void>()
  constructor(private ahead = 0) {}
  now(): Date {
    return new Date(Date.now() + this.ahead)
  }
  goTo(at: Date): void {
    this.ahead = at.getTime() - Date.now()
    for (const look of [...this.waits]) look()
  }
  waitUntil(time: Date, signal?: AbortSignal): Promise<void> {
    return new Promise((resolve, reject) => {
      if (signal?.aborted) return reject(signal.reason)
      let timer: Timer | undefined
      const done = (end: () => void) => {
        clearTimeout(timer)
        this.waits.delete(look)
        signal?.removeEventListener('abort', aborted)
        end()
      }
      const aborted = () => done(() => reject(signal!.reason))
      const look = () => {
        clearTimeout(timer)
        const left = time.getTime() - this.now().getTime()
        if (left <= 0) return done(resolve)
        timer = setTimeout(look, Math.min(left, 2 ** 31 - 1))
      }
      signal?.addEventListener('abort', aborted, { once: true })
      this.waits.add(look)
      look()
    })
  }
}

export const LETTERS = { package: 'letters', agent: 'writer' }
/** `polite` has five levels, and `asks` is a program that costs nothing. */
export const letterFiles = (told = 'Be friendly.', more: Record<string, string> = {}): Map<string, Uint8Array> => {
  const files: Record<string, string> = {
    'agent-package.yaml': 'format: nexgile.agents/v1\nname: letters\nversion: "0.0.0"\ntitle: Letters\ndescription: Answers letters of customers.\nowner: role:shop-lead\n',
    'models.yaml': 'models: { main: { description: Writes }, judge: { description: Judges } }\n',
    'agents/writer.yaml': `id: writer
title: Answers letters
role: You answer the letters of customers.
instructions: ${told}
model: main
mode: read
tools: []
input: { type: object, properties: { letter: { type: string, maxLength: 2000 } }, required: [letter] }
output: { type: object, properties: { answer: { type: string, maxLength: 2000 } }, required: [answer] }
budget: { money: { amount: "0.05", currency: EUR } }
max_model_calls: 3
`,
    'workflows/letter.yaml': `id: letter
title: Answer a letter
time_zone: Europe/Berlin
case: { key: "\${input.number}" }
triggers: [{ id: by-hand, kind: manual }, { id: from-shop, kind: api }]
input: { type: object, properties: { number: { type: string, maxLength: 100 }, letter: { type: string, maxLength: 2000 } }, required: [number, letter] }
steps:
  - { id: write, title: Write the answer, kind: agent, agent: writer, with: { letter: "\${input.letter}" } }
  - { id: done, title: Done, kind: end, result: answered }
output: { answer: "\${steps.write.output.answer}" }
deadline: 1d
`,
    'judges/polite.yaml': `id: polite
title: Speaks with respect
question: Does the answer speak to the customer with respect?
scale: { levels: [It is rude., It is cold., It is neutral., It is friendly., It is friendly and warm.] }
good_from: 4
of: "\${output.answer}"
`,
    'judges/short.yaml': 'id: short\ntitle: Is short\ncheck: { kind: length, of: characters, max: 400 }\nof: "${output.answer}"\n',
    'tests/friendly.yaml': 'id: friendly\ntitle: A friendly answer\nworkflow: letter\ninput: { number: "1", letter: Hello }\nmust: true\nexpect: { result: answered }\n',
    ...more,
  }
  return new Map(Object.entries(files).map(([path, text]) => [path, new TextEncoder().encode(text)]))
}

export const POLITE = { package: 'letters', agent: 'writer', judges: [{ judge: 'polite' }], percent: 100, atMost: 50, money: '5.00', warnUnder: 4 }

export class QualityWorld {
  readonly writer = startScriptedModel()
  readonly judge = startScriptedModel()
  /** Everything that the judge was asked. */
  readonly asked: string[] = []
  /** What the agent writes, by what it was told and what it was given. */
  writes = (told: string, letter: string): string => (told.includes('Be friendly.') ? `Dear customer, thank you for your letter about ${letter}.` : `Read the rules about ${letter}.`)
  /** 1 to 5, and why. */
  says = (text: string): { level: number; reason: string } => (/Dear customer/.test(text) ? { level: 5, reason: 'It thanks for the letter' } : { level: 2, reason: 'It sends the customer away' })
  /** Holds every answer of the judge until it is over. */
  before: () => Promise<unknown> = async () => {}

  constructor() {
    this.writer.script = ({ system, input }) => ({ says: { answer: this.writes(system, String(input.letter ?? input.question)) } })
    this.judge.script = async ({ asked }) => {
      this.asked.push(asked[0]!)
      await this.before()
      return { says: this.says(asked[0]!) }
    }
  }

  settings = (quality: object | null = { letters: POLITE }, features = ['quality', 'settings']) => (text: string): string => {
    const model = (connection: string, name: string) => `{ connection: ${connection}, model: ${name}, prices: { input: "1.00", output: "2.00" } }`
    return withFeatures(...(features as Parameters<typeof withFeatures>))(text).replace('  sales:\n', `${quality === null ? '' : `    quality: ${JSON.stringify(quality)}\n`}  sales:\n`)
      + `models:\n  exchangeRates: { EUR: "1.10" }\n  connections:\n    own: { kind: openai-compatible, address: "${this.writer.url}", key: none }\n    judges: { kind: openai-compatible, address: "${this.judge.url}", key: none }\n  areas:\n    finance: { main: ${model('own', 'made-up')}, judge: ${model('judges', 'made-up-judge')} }\nnetwork: { noProxy: [127.0.0.1] }\n`
  }

  async stop(): Promise<void> {
    await Promise.all([this.writer.stop(), this.judge.stop()])
  }
}

/** Installs and activates it. The tests of its report ran long before every day of a test. */
export async function lettersIn(program: Program, files = letterFiles(), areaId = 'finance'): Promise<string> {
  const at = new Date(program.runtime.clock.now().getTime() - 3_600_000)
  const releaseId = await installedRelease(program, { files, models: { main: 'made-up', judge: 'made-up-judge' }, tested: { madeAt: at }, signedAt: at }, areaId)
  const result = await program.runtime.releases.activate({ areaId, releaseId, actor: { kind: 'person', id: 'test' }, reason: 'For a test' })
  if (result.kind === 'refused') throw new Error(result.message)
  return releaseId
}

let number = 0
/** Runs that are over, one for each letter. */
export async function answered(program: Program, caller: TestCaller, letters: readonly string[], areaId = 'finance', workflow = 'letter'): Promise<string[]> {
  const runs = await Promise.all(letters.map(async (letter) => {
    const { status, body } = await call(program, caller, 'POST', `/api/v1/areas/${areaId}/workflows/${workflow}/runs`, { input: { number: `ticket-${++number}`, letter } })
    if (status !== 201) throw new Error(`${status} ${JSON.stringify(body)}`)
    return body.runId as string
  }))
  await until(`the end of ${runs.length} runs`, async () => (await program.runtime.store.inArea(areaId, async (tx) => (await import('@nexgile/agent-runtime/store')).listRuns(tx, { ids: runs, limit: runs.length }))).every(({ state }) => state === 'done'))
  return runs
}

/** A quarter past midnight in the area `finance`, `days` days after the day of `at`. In summer it is an hour later. */
export const morningAfter = (at: Date, days = 1): Date => {
  const day = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Berlin' }).format(at)
  return new Date(Date.parse(`${day}T23:15:00Z`) + (days - 1) * 86_400_000)
}

export interface People {
  ada: TestCaller
  olga: TestCaller
  bo: TestCaller
  audra: TestCaller
}
/** Their sessions last for the whole test, however many days go by in it. */
export async function peopleOf(program: Program): Promise<People> {
  const endsAt = new Date(program.runtime.clock.now().getTime() + 400 * 86_400_000)
  const one = (name: string, role: string) => addPerson(program, name, { finance: [role] }, { endsAt })
  const [ada, olga, bo, audra] = await Promise.all([one('Ada', 'administrator'), one('Olga', 'operator'), one('Bo', 'builder'), one('Audra', 'auditor')])
  return { ada: ada!, olga: olga!, bo: bo!, audra: audra! }
}
export type { Settings, TestInstallation }
