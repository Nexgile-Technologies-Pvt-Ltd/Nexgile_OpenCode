/**
 * Measures what each ready skill is good for (BLD-6, docs/agents/skills.md#ready-skills): its ten cases run with a real model, once with the skill and once without it, and a second model
 * answers the questions about each answer. All else is the same for both: the agent, its words, its limits and the cases.
 *
 *   export ANTHROPIC_API_KEY=…                                                                       # your own, from the environment only
 *   bun packages/agent-spec/scripts/ready-skills-measure.ts --only meeting-minutes --runs 1        # one skill, each case once: about 20 answers and their judges
 *   bun packages/agent-spec/scripts/ready-skills-measure.ts --most 20                              # all that nobody measured in this version, each case three times, for 20 dollars at most
 *   bun packages/agent-spec/scripts/ready-skills-measure.ts --service https://models.acme.test/v1 --key ACME_KEY --model small --judge large
 *   bun packages/agent-spec/scripts/ready-skills-measure.ts --dry …                                  # says the numbers and writes nothing, to try another model
 *
 * The result goes into `ready-skills/<id>/measured.yaml` after each skill, so a run that was stopped goes on where it was. Then `bun packages/agent-spec/scripts/ready-skills.ts` brings it to
 * the page. A skill that makes its cases less than 15 points of 100 better does not ship: its number is written all the same, and the tests of this package are red until it is better.
 * A case that could not run is no result: nothing is written then, and the command says why.
 *
 * It needs what `nexgile-agents test` needs (docs/agents/tests.md): Docker, or a PostgreSQL in NEXGILE_DEV_DATABASE. The programs of ten skills run in the sealed box,
 * which needs Docker and its image: build it as docs/agents/sealed-box.md says, and name it in NEXGILE_DEV_BOX_IMAGE.
 * The exit code is 0 when all of them are good enough, 1 when one is not or could not run, and 2 for a wrong call.
 */
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { parseArgs } from 'node:util'
import { parse, stringify } from 'yaml'
import type { PackageFiles } from '../src/files/index.ts'
import { READY_SKILL_IDS, type ReadySkillId } from '../src/skills/ready/ids.ts'
import { isReadySkillId, type ReadySkill, type ReadySkillCase, type ReadySkillFiles, type ReadySkillLanguage, type ReadySkillMeasured } from '../src/skills/ready/index.ts'
import { projectOfSkill } from '../src/skills/ready/project.ts'
import { readReadySkill, SKILLS_FOLDER } from './ready-skills.ts'

/** Points of 100 by which a skill has to make its cases better. */
export const BETTER_BY = 15
class WrongCall extends Error {}

export interface Models {
  model: string
  /** Another one than `model`: none judges what it wrote itself. */
  judge: string
  /** Null: Anthropic. Else the address of a service that speaks like the API of OpenAI. */
  service: string | null
  /** The variable that holds the key. Null: the service asks for none, such as one on this machine. */
  key: string | null
}
/** What `nexgile-agents test --json` says, as far as it is read here. */
export interface TestsSaid {
  cost_usd: string
  results: ReadonlyArray<{ test: string; result: 'passed' | 'failed' | 'could_not_run'; problem: { code: string; message: string } | null }>
}
/** Runs the tests of a package that is made of these files, and gives back what came of them. */
export type RunTests = (files: PackageFiles, runs: number) => Promise<TestsSaid>

/** The settings beside a package: the two models, and the parts that such an agent uses. */
export const settingsOf = ({ model, judge, service, key }: Models): string => {
  const connection = service === null ? { kind: 'anthropic', key: { env: key } } : { kind: 'openai-compatible', address: service, key: key === null ? 'none' : { env: key } }
  // a service that says no price costs nothing here
  const prices = service === null ? {} : { prices: { input: '0', output: '0' } }
  return stringify({ models: { connections: { mine: connection }, roles: { main: { connection: 'mine', model, ...prices }, judge: { connection: 'mine', model: judge, ...prices } } } })
}

/** Somebody who writes German gets the German skill, and everybody else the English one, as in a company. */
function groupsOf(cases: readonly ReadySkillCase[]): Array<{ language: ReadySkillLanguage; cases: ReadySkillCase[] }> {
  const groups = Map.groupBy(cases, (one): ReadySkillLanguage => (one.in === 'de' ? 'de' : 'en'))
  return [...groups].map(([language, own]) => ({ language, cases: own }))
}

export interface Measured { counts: Pick<ReadySkillMeasured, 'cases' | 'runs' | 'with' | 'without'>; costUsd: number; /** The cases that the skill did not get right each time, and how often. */ missed: Array<{ test: string; right: number }> }

/** Runs the cases with the skill and without it. Throws when one could not run: a number that leaves something out is none. */
export async function measureSkill({ skill, content }: { skill: ReadySkill; content: ReadySkillFiles }, runs: number, run: RunTests): Promise<Measured> {
  const right = { with: 0, without: 0 }
  const each = new Map<string, number>()
  let costUsd = 0
  for (const { language, cases } of groupsOf(content.cases)) {
    for (const hasSkill of [true, false]) {
      const said = await run(projectOfSkill({ skill, language, files: content.files[language], cases, name: `measure-${skill.id}`.slice(0, 60), hasSkill }), runs)
      costUsd += Number(said.cost_usd)
      const none = said.results.find(({ result }) => result === 'could_not_run')
      if (none) throw new Error(`${none.test} could not run: ${none.problem?.message ?? 'nobody knows why'}`)
      if (said.results.length !== cases.length * runs) throw new Error(`${said.results.length} results came, and ${cases.length * runs} were asked for.`)
      for (const { test, result } of said.results) {
        const isRight = result === 'passed' ? 1 : 0
        right[hasSkill ? 'with' : 'without'] += isRight
        if (hasSkill) each.set(test, (each.get(test) ?? 0) + isRight)
      }
    }
  }
  return { counts: { cases: content.cases.length, runs, ...right }, costUsd, missed: [...each].filter(([, times]) => times < runs).map(([test, times]) => ({ test, right: times })) }
}

export const pointsOf = ({ cases, runs, with: withIt, without }: Measured['counts']): number => ((withIt - without) / (cases * runs)) * 100

/** The command line of this repository, as people get it. */
function commandLine(folder: string): string {
  const { success, stdout, stderr } = Bun.spawnSync(['bun', join(import.meta.dir, '../../adk/scripts/build.ts'), folder])
  if (!success) throw new Error(`The command line could not be built: ${stderr.toString().trim().slice(-500)}`)
  return stdout.toString().trim().split('\n').at(-1)!
}

/** The Runtime of this repository, so that no image has to be there. */
const RUNTIME = join(import.meta.dir, '../../../apps/agent-runtime/src/main.ts')

function answerOf(text: string): Partial<TestsSaid> & { error?: { message: string }; findings?: unknown } {
  try { return JSON.parse(text) as ReturnType<typeof answerOf> } catch { return {} }
}

function runnerOf(scratch: string, models: Models, minutes: string): RunTests {
  const command = commandLine(join(scratch, 'bin'))
  const folder = join(scratch, 'package')
  return async (files, runs) => {
    rmSync(folder, { recursive: true, force: true })
    for (const [path, bytes] of files) {
      mkdirSync(dirname(join(folder, path)), { recursive: true })
      writeFileSync(join(folder, path), bytes)
    }
    writeFileSync(join(folder, '.nexgile-dev.yaml'), settingsOf(models))
    const running = Bun.spawn(['node', command, 'test', folder, '--runs', String(runs), '--minutes', minutes, '--json'], { stdin: 'ignore', stdout: 'pipe', stderr: 'pipe', env: { NEXGILE_DEV_PROGRAM: RUNTIME, ...process.env } })
    const [out, error] = await Promise.all([new Response(running.stdout).text(), new Response(running.stderr).text(), running.exited])
    // a test that failed ends it with 1 too, and then the results are there
    const said = answerOf(out)
    if (!said.results) throw new Error(`The tests did not run: ${said.error?.message ?? (said.findings ? JSON.stringify(said.findings).slice(0, 800) : (error || out).trim().slice(-800))}`)
    return { cost_usd: said.cost_usd ?? '0', results: said.results }
  }
}

const OPTIONS = {
  only: { type: 'string', multiple: true }, runs: { type: 'string', default: '3' }, minutes: { type: 'string', default: '10' }, most: { type: 'string' }, again: { type: 'boolean' }, dry: { type: 'boolean' },
  model: { type: 'string' }, judge: { type: 'string' }, service: { type: 'string' }, key: { type: 'string' },
} as const

export interface Wanted { ids: ReadySkillId[]; runs: number; minutes: string; most: number | null; again: boolean; dry: boolean; models: Models }

export function wantedOf(args: string[], env: Record<string, string | undefined>): Wanted {
  let values
  try { values = parseArgs({ args, options: OPTIONS }).values } catch (error) { throw new WrongCall((error as Error).message) }
  const { only = [...READY_SKILL_IDS], service = null, most } = values
  const other = only.find((id) => !isReadySkillId(id))
  if (other !== undefined) throw new WrongCall(`There is no ready skill "${other}".`)
  if (!/^[1-9]\d?$/.test(values.runs) || !/^[1-9]\d{0,2}$/.test(values.minutes)) throw new WrongCall('--runs is a number from 1 to 99, and --minutes one from 1 to 999.')
  if (most !== undefined && !(Number(most) > 0)) throw new WrongCall('--most is an amount in US dollars, such as 20.')
  if (service !== null && (values.model === undefined || values.judge === undefined)) throw new WrongCall('--service needs the names of two models there: --model and --judge.')
  const key = values.key ?? (service === null ? 'ANTHROPIC_API_KEY' : null)
  if (key !== null && !/^[A-Za-z_]\w*$/.test(key)) throw new WrongCall('--key takes the name of a variable, and never the key itself.')
  if (key !== null && !env[key]) throw new WrongCall(`The variable ${key} is not set. This asks a real model, with your own key.`)
  // a small and cheap one, as in most companies, and another one that judges
  const models: Models = { model: values.model ?? 'claude-haiku-5-5', judge: values.judge ?? 'claude-sonnet-5-6', service, key }
  if (models.model === models.judge) throw new WrongCall('The model that judges has to be another one than the model that writes.')
  return { ids: only as ReadySkillId[], runs: Number(values.runs), minutes: values.minutes, most: most === undefined ? null : Number(most), again: values.again ?? false, dry: values.dry ?? false, models }
}

async function main(args: string[]): Promise<number> {
  const { ids, runs, minutes, most, again, dry, models } = wantedOf(args, process.env)
  const fileOf = (id: ReadySkillId) => join(SKILLS_FOLDER, id, 'measured.yaml')
  const scratch = mkdtempSync(join(tmpdir(), 'ready-skills-'))
  let [spent, isGood] = [0, true]
  try {
    let run: RunTests | null = null
    for (const id of ids) {
      const one = readReadySkill(id)
      const { version } = one.skill
      if (!again && existsSync(fileOf(id)) && (parse(readFileSync(fileOf(id), 'utf8')) as ReadySkillMeasured).version === version) {
        console.log(`${id} ${version}: measured already.`)
        continue
      }
      if (most !== null && spent >= most) {
        console.log(`${spent.toFixed(2)} US dollars are spent, and ${most} were allowed. The same command goes on with ${id}.`)
        return 1
      }
      run ??= runnerOf(scratch, models, minutes)
      try {
        const { counts, costUsd, missed } = await measureSkill(one, runs, run)
        spent += costUsd
        const measured: ReadySkillMeasured = { version, model: models.model, judge: models.judge, day: new Date().toISOString().slice(0, 10), ...counts }
        if (!dry) writeFileSync(fileOf(id), stringify(measured))
        const points = pointsOf(counts)
        if (points < BETTER_BY) isGood = false
        console.log(`${id} ${version}: with it ${counts.with} of ${counts.cases * runs} right, without it ${counts.without}: ${points.toFixed(0)} points${points < BETTER_BY ? `, and it needs ${BETTER_BY}. It does not ship like this` : ''}. ${costUsd.toFixed(2)} US dollars.${missed.length > 0 ? ` Not right each time: ${missed.map(({ test, right }) => `${test} (${right} of ${runs})`).join(', ')}.` : ''}`)
      } catch (error) {
        isGood = false
        console.error(`${id} ${version}: no result. ${(error as Error).message}`)
      }
    }
  } finally { rmSync(scratch, { recursive: true, force: true }) }
  return isGood ? 0 : 1
}

if (import.meta.main) {
  process.exitCode = await main(process.argv.slice(2)).catch((error: unknown) => {
    if (!(error instanceof WrongCall)) throw error
    console.error(error.message)
    return 2
  })
}
