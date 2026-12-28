/**
 * The workflows of every example and every ready project, run by the real interpreter with made-up systems, people and models, which now and
 * then say no, fail or never answer. A program of its own: it prints a line of JSON for each run, with its record and how its steps stand in
 * the journal, so that a page can be held to it without the Runtime in its own code (#2048).
 *
 *   bun runs-of-examples.ts [how many runs of each workflow]
 */
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'
import { readPackage } from '@nexgile/agent-spec/files'
import type { AgentPackage } from '@nexgile/agent-spec/schema'
import { type Random, randomFrom, valueOf } from '@nexgile/agent-spec/testing'
import { approvalSignal, type JsonObject, type KeptEvent } from '../../contracts/index.ts'
import { ManualClock, MemoryGateway, MemoryWorkflows, scoreReply, ScriptedModel, SystemSays } from '../../testing/index.ts'

export interface RunOfExample {
  /** `fixtures/v1/refund` */
  from: string
  /** The workflow, as the package has it. */
  workflow: object
  events: Array<Pick<KeptEvent, 'number' | 'at' | 'actor' | 'event'>>
  /** The keys of its steps, and how the interpreter left each of them. */
  steps: Record<string, string>
}

const SPEC = resolve(import.meta.dir, '../../../../agent-spec')
const foldersIn = (folder: string): string[] => readdirSync(join(SPEC, folder)).map(name => join(SPEC, folder, name)).filter(path => statSync(path).isDirectory())

function packageIn(folder: string): AgentPackage {
  const files = readdirSync(folder, { recursive: true, encoding: 'utf8' }).map(path => join(folder, path)).filter(path => statSync(path).isFile())
  const read = readPackage(new Map(files.map(path => [relative(folder, path).replaceAll('\\', '/'), new Uint8Array(readFileSync(path))])))
  if (!read.ok) throw new Error(`${folder}: ${JSON.stringify(read.problems.slice(0, 3))}`)
  const pkg = structuredClone(read.package.model)
  // as the owners of the entries would have approved them for today
  for (const entry of [pkg.objects, pkg.reads, pkg.actions, pkg.rules].flatMap(of => Object.values(of))) Object.assign(entry, { state: 'approved', valid: { from: '2020-01-01', until: null } })
  return pkg
}

function worldOf(pkg: AgentPackage, random: Random): MemoryWorkflows {
  const clock = new ManualClock()
  const answers = (output: Parameters<typeof valueOf>[0] | undefined) => ({
    run: () => {
      const luck = random.below(12)
      if (luck === 0) throw new SystemSays('refused', 'made_up_no')
      if (luck === 1) throw new SystemSays('not_sent', 'unavailable')
      return output ? valueOf(output, random) : null
    },
  })
  const gateway = new MemoryGateway({
    clock,
    reads: Object.fromEntries(Object.entries(pkg.reads).map(([id, { output }]) => [id, answers(output)])),
    actions: Object.fromEntries(Object.entries(pkg.actions).map(([id, { output }]) => [id, { ...answers(output), needsApproval: () => random.below(2) === 0 }])),
  })
  const models = new ScriptedModel((request) => {
    const said = scoreReply(request, { classOf: (_given, titles) => Object.fromEntries(titles.map(title => [title, random.below(100)])), pointsOf: () => random.below(101), judge: () => random.below(3) > 0 })
    if (said !== null) return said
    const { instructions } = request
    const agent = Object.values(pkg.agents).find(one => instructions.includes(one.instructions.trim().slice(0, 40)))
    return JSON.stringify(agent?.output ? valueOf(agent.output, random) : { text: 'a' })
  })
  return new MemoryWorkflows(pkg, { gateway, models, functions: async () => ({ kind: 'done', output: random.below(100) }) })
}

/** People decide and answer, and what is waited for from outside comes. */
async function accompany(world: MemoryWorkflows, random: Random): Promise<boolean> {
  const gateway = world.gateway as MemoryGateway
  const approval = gateway.approvals.find(({ state }) => state === 'open')
  if (approval) {
    gateway.decide(approval.approvalId, random.below(4) === 0 ? 'refused' : 'given')
    await world.engine.signal({ runId: approval.request.scope.runId, name: approvalSignal(approval.approvalId), signalId: approval.approvalId, value: approval.state })
    return true
  }
  const question = world.questions.open[0]
  if (question) {
    await world.questions.answer({ areaId: 'finance', questionId: question.questionId, person: 'mia', answer: valueOf(question.request.form as never, random) })
    return true
  }
  const wait = world.waits[0]
  return wait !== undefined && random.below(2) === 0 && (await world.tell(wait.event, wait.key, { from: 'outside' }, `event-${world.record.events.length}`)) > 0
}

/** With the runs that the steps of a run have started. */
export async function* runsOfExamples(times: number): AsyncGenerator<RunOfExample> {
  for (const folder of [...foldersIn('fixtures/v1'), ...foldersIn('ready')]) {
    const pkg = packageIn(folder)
    for (const id of Object.keys(pkg.workflows)) for (let seed = 1; seed <= times; seed++) {
      const random = randomFrom(seed)
      const world = worldOf(pkg, random)
      const { input } = pkg.workflows[id]!
      const runId = await world.start(id, (input ? valueOf(input, random) : {}) as JsonObject)
      let isCanceled = false
      await world.play(runId, async at => {
        // some are ended by a person in the middle
        if (seed % 6 === 0 && !isCanceled && at.record.events.length > 8) return (isCanceled = await at.cancel(runId))
        return accompany(at, random)
      })
      for (const [one, { start }] of world.journal.runs) {
        yield { from: relative(SPEC, folder), workflow: pkg.workflows[start.workflow]!, events: world.record.events.filter(({ runId: of }) => of === one).map(({ number, at, actor, event }) => ({ number, at, actor, event })), steps: world.journal.stepsOf(one) }
      }
    }
  }
}

if (import.meta.main) for await (const run of runsOfExamples(Number(Bun.argv[2] ?? 1))) console.log(JSON.stringify(run))
