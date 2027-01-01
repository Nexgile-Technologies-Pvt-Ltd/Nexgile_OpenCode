/**
 * Made-up incidents (AUT-6, #2353): eight stories of the Fabrikam Shop with an alarm, logs, numbers, pull requests and one true cause each; two of them without a cause that can be found
 * (`fake-incidents/stories.ts`). Development and tests only. It is a part of `fake-oauth-mcp` (port 4130, `/incidents/`), so a workspace reaches its Grafana as a source:
 *
 *   /incidents/<run>/mcp                 the Grafana of that run, with the token `made-up-grafana-token`. 404 until the run began.
 *   GET  /incidents/_dev/stories         what there is
 *   POST /incidents/_dev/begin           { run, story, address?, beganAt? }: the trouble began some minutes ago, and the alarm goes to the address of a project in Specs (on this machine only)
 *   POST /incidents/_dev/alarm           { run, status?, address }: the alarm once more, or `resolved`
 *   POST /incidents/_dev/storm           { run, address, count? }: that many different alarms at once
 *   POST /incidents/_dev/away            { run, logs?, numbers? }: `away`, `refused` or `slow`; null brings it back
 *   GET  /incidents/_dev/record?run=     what was asked, and whether somebody called a tool that writes
 *
 * The repository of a run is written with `publish` of `fake-incidents/repository.ts`: `bun infra/dev/fake-incidents.ts <run> <story> <owner/name> [address]` does both.
 */
import type { IncomingMessage, ServerResponse } from 'node:http'
import { type Away, GRAFANA_TOKEN, grafanaAlarm, MadeUpGrafana } from './fake-incidents/grafana.ts'
import { STORIES, storyOf } from './fake-incidents/stories.ts'
import { onThisMachine } from './webhooks.ts'

export { GRAFANA_TOKEN, grafanaAlarm, MadeUpGrafana } from './fake-incidents/grafana.ts'
export { isTrueCause } from './fake-incidents/judge.ts'
export { publish, writeHistory } from './fake-incidents/repository.ts'
export { STORIES, type Story, storyOf } from './fake-incidents/stories.ts'

const MINUTE = 60_000
/** Runs that are remembered; the oldest goes. */
const RUNS = 100

export class FakeIncidents {
  readonly runs = new Map<string, MadeUpGrafana>()
  constructor(private readonly now: () => number = Date.now) {}

  begin(run: string, storyId: string, beganAt?: number): MadeUpGrafana {
    const story = storyOf(storyId)
    if (!story) throw new RangeError(`there is no story "${storyId}"; there are ${STORIES.map(({ id }) => id).join(', ')}`)
    if (!/^[a-z0-9][a-z0-9-]{0,60}$/.test(run) || run === '_dev') throw new RangeError('run has to be small letters, digits and -')
    // the alarm comes now, and the trouble began before it, at a whole minute
    const grafana = new MadeUpGrafana(story, Math.floor((beganAt ?? this.now() - story.alarmAt * MINUTE) / MINUTE) * MINUTE, this.now)
    this.runs.delete(run)
    this.runs.set(run, grafana)
    if (this.runs.size > RUNS) this.runs.delete(this.runs.keys().next().value!)
    return grafana
  }

  private async bring(address: unknown, body: Record<string, unknown>): Promise<number | null> {
    if (address === undefined || address === null) return null
    if (typeof address !== 'string' || !onThisMachine(address)) throw new RangeError('address has to be one of this machine')
    const answer = await fetch(address, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(20_000) })
    await answer.arrayBuffer()
    return answer.status
  }

  private async command(name: string, input: Record<string, unknown>): Promise<unknown> {
    if (name === 'begin') {
      const grafana = this.begin(String(input.run), String(input.story), typeof input.beganAt === 'number' ? input.beganAt : undefined)
      return { run: input.run, story: grafana.story.id, beganAt: grafana.beganAt, alarm: await this.bring(input.address, grafanaAlarm(grafana.story, grafana.beganAt, 'firing', this.now())) }
    }
    const grafana = this.runs.get(String(input.run))
    if (!grafana) throw new RangeError(`the run "${String(input.run)}" did not begin`)
    const { story, beganAt } = grafana
    if (name === 'alarm') return { alarm: await this.bring(input.address, grafanaAlarm(story, beganAt, input.status === 'resolved' ? 'resolved' : 'firing', this.now())) }
    if (name === 'storm') {
      const count = Math.min(200, Math.max(1, Number(input.count) || 60))
      const answers = await Promise.all(Array.from({ length: count }, (_, n) => this.bring(input.address, grafanaAlarm(story, beganAt, 'firing', this.now(), { service: `service-${n + 1}`, title: `service-${n + 1}: does not answer` }))))
      return { alarms: answers.length, taken: answers.filter((status) => status === 200).length }
    }
    if (name === 'away') {
      const what = (value: unknown): Away | undefined => (value === 'away' || value === 'refused' || value === 'slow' ? value : undefined)
      grafana.away = { ...('logs' in input ? { logs: what(input.logs) } : { logs: grafana.away.logs }), ...('numbers' in input ? { numbers: what(input.numbers) } : { numbers: grafana.away.numbers }) } as MadeUpGrafana['away']
      return { away: grafana.away }
    }
    throw new RangeError(`there is no command "${name}"`)
  }

  /** Answers what is below `/incidents/`; false when it is not for it. */
  async handle(request: IncomingMessage, response: ServerResponse): Promise<boolean> {
    const url = new URL(request.url ?? '/', 'http://localhost')
    const [, first, run, what] = url.pathname.split('/')
    if (first !== 'incidents' || !run) return false
    const say = (status: number, body: unknown) => {
      response.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body))
      return true
    }
    if (run !== '_dev') {
      const grafana = this.runs.get(run)
      if (!grafana || what !== 'mcp') return say(404, { error: 'not_found' })
      await grafana.server.handle(request, response)
      return true
    }
    if (request.method === 'GET' && what === 'stories') return say(200, STORIES.map(({ id, service, alarm, cause }) => ({ id, service, alarm: alarm.title, cause: cause?.kind ?? null })))
    if (request.method === 'GET' && what === 'record') {
      const grafana = this.runs.get(url.searchParams.get('run') ?? '')
      return grafana ? say(200, { calls: grafana.calls, writes: grafana.calls.filter(({ isWrite }) => isWrite).length }) : say(404, { error: 'the run did not begin' })
    }
    if (request.method !== 'POST' || !what) return say(404, { error: 'not_found' })
    try {
      const chunks: Buffer[] = []
      for await (const chunk of request) chunks.push(chunk as Buffer)
      const input: unknown = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}')
      if (typeof input !== 'object' || input === null || Array.isArray(input)) return say(400, { error: 'the body has to be a JSON object' })
      return say(200, await this.command(what, input as Record<string, unknown>))
    } catch (error) {
      if (error instanceof RangeError || error instanceof SyntaxError) return say(400, { error: error.message })
      throw error
    }
  }
}

if (import.meta.main) {
  const { refuseOutsideDevelopment } = await import('./guard.ts')
  const { stackPaths } = await import('../../scripts/cloud-dev/paths.ts')
  const { join } = await import('node:path')
  refuseOutsideDevelopment('fake-incidents')
  const [run, story, repository, address] = process.argv.slice(2)
  if (!run || !story || !repository) {
    console.error(`Usage: bun infra/dev/fake-incidents.ts <run> <story> <owner/name> [address of the project's alarms]\nStories: ${STORIES.map(({ id }) => id).join(', ')}`)
    process.exit(1)
  }
  const found = storyOf(story)
  if (!found) throw new Error(`there is no story "${story}"`)
  const { publish } = await import('./fake-incidents/repository.ts')
  const beganAt = Math.floor((Date.now() - found.alarmAt * MINUTE) / MINUTE) * MINUTE
  const merged = await publish(found, beganAt, repository, { gitRoot: join(stackPaths().dataDir, 'git') })
  const port = process.env.NEXGILE_DEV_OAUTH_MCP_PORT || 4130
  const answer = await fetch(`http://127.0.0.1:${port}/incidents/_dev/begin`, { method: 'POST', body: JSON.stringify({ run, story, beganAt, ...(address && { address }) }) })
  console.log(`${merged.map(({ number, title }) => `#${number} ${title}`).join('\n')}\n${answer.status} ${await answer.text()}\nIts Grafana: http://127.0.0.1:${port}/incidents/${run}/mcp, token ${GRAFANA_TOKEN}`)
}
