/**
 * Sealed boxes for the scripts of a package on this machine (docs/agents/scripts.md). When its steps or its skills have code and the settings name no service
 * that makes boxes, `dev` and `test` start one beside the Runtime: the same program as in production. It needs Docker, whatever else runs without.
 * The code here is that of the person at this machine, so a container without rights is enough. With gVisor in Docker, the boxes have its walls.
 */
import { randomBytes } from 'node:crypto'
import { chmodSync, readFileSync } from 'node:fs'
import { availableParallelism } from 'node:os'
import { type AgentPackage, agentOfStep, agentsOfTeam, walkSteps } from '@nexgile/agent-spec/schema'
import { filesBeside, programsAmong } from '@nexgile/agent-spec/skills'
import type { Surroundings } from '../command.ts'
import { CommandError, EXIT, wrongUse } from '../exit.ts'
import { VERSION } from '../version.ts'
import { writeWhole } from '../whole-file.ts'
import { type Child, startChild } from './child.ts'
import { containerOf } from './database.ts'
import { type Docker, lastWords } from './docker.ts'
import type { Place } from './place.ts'
import { ask, freePort, type Launcher } from './program.ts'
import { BOXES_KEY, DEV_FILE } from './settings.ts'

/** The image of which each box is made. It comes with the Runtime of the same version. */
export const BOX_IMAGE_VARIABLE = 'NEXGILE_DEV_BOX_IMAGE'
const PUBLISHED = `ghcr.io/nexgile-technologies-pvt-ltd/agent-box:${VERSION}`
const SETTINGS = 'boxes.yaml'
const LOG = 'boxes.log'
/** Beside the ports of the Runtime, so that a look at them says what belongs together. */
const FIRST_PORT = 4220
/** The first box of a new image takes longest. */
const READY_MS = 90_000
/** It takes its boxes away. */
const STOP_MS = 15_000
const MOST_PORTS = 10

const problem = (code: string, message: string): CommandError => new CommandError(EXIT.problem, code, message)
const OWN_SERVICE = `Or name a service that makes them in ${DEV_FILE}: "boxes: { address: <address>, key: { env: <variable> } }" (docs/agents/sealed-box.md).`

/** Whether this skill has a program that an agent can run. */
const hasProgram = ({ skillFiles }: Pick<AgentPackage, 'skillFiles'>, skill: string): boolean => programsAmong(filesBeside(skillFiles, skill)).length > 0

/** Whether a package has code of its own at all: that of a step, or a program of a skill. */
export const hasCode = (pkg: Pick<AgentPackage, 'python' | 'javascript' | 'skillFiles' | 'skills'>): boolean =>
  Object.keys(pkg.python).length + Object.keys(pkg.javascript).length > 0 || Object.keys(pkg.skills).some((skill) => hasProgram(pkg, skill))

/** What is to run: workflows, and agents that somebody talks with. */
export interface AtWork {
  workflows?: Iterable<string>
  agents?: Iterable<string>
}

/** Whether one of these workflows, or one that they start, has a step with code, or an agent at work has a skill with a program. */
export function runsCode(pkg: Pick<AgentPackage, 'agents' | 'skillFiles' | 'workflows'>, atWork: AtWork): boolean {
  const { workflows, agents } = pkg
  const seen = new Set(atWork.workflows)
  const asked = new Set(atWork.agents)
  let found = false
  for (const name of seen) {
    if (!Object.hasOwn(workflows, name)) continue
    walkSteps(workflows[name]!, (step) => {
      if (step.kind === 'script') found = true
      else if (step.kind === 'workflow') seen.add(step.workflow)
      const agent = agentOfStep(step)
      if (agent !== null) asked.add(agent)
    })
  }
  if (found) return true
  const atHand = [...asked].flatMap((id) => agentsOfTeam(agents, id)).flatMap((id) => [...(agents[id]!.skills ?? []), ...(agents[id]!.always_read ?? [])])
  return [...new Set(atHand)].some((skill) => hasProgram(pkg, skill))
}

export function boxImageOf({ env }: Pick<Surroundings, 'env'>): string {
  const image = env[BOX_IMAGE_VARIABLE] || PUBLISHED
  if (!/^[a-z0-9][\w.:/@-]*$/.test(image)) throw wrongUse(`${BOX_IMAGE_VARIABLE} has the name of an image, such as nexgile/agent-box:dev.`)
  return image
}

/** What the service says about itself (packages/agent-runtime/src/box/service.ts). */
interface State {
  way: 'gvisor' | 'container' | null
  why: string | null
  /** Whether its first trial from inside a box is over. */
  hasTried: boolean
}

export class Boxes {
  /** Settles when the service is gone although nobody stopped it. */
  readonly gone: Promise<string>
  private isGone!: (why: string) => void
  private readonly key = randomBytes(32).toString('hex')
  private port = FIRST_PORT
  private child: Child | null = null
  private isStopping = false
  private way: State['way'] = null

  constructor(
    private readonly launcher: Launcher,
    private readonly docker: Docker,
    private readonly place: Place,
    private readonly around: Surroundings,
  ) {
    this.gone = new Promise((resolve) => (this.isGone = resolve))
  }

  /** For the settings of the Runtime. */
  get link(): { address: string; key: string } {
    return { address: `http://127.0.0.1:${this.port}`, key: this.key }
  }

  /** For people. */
  get says(): string {
    return `${this.way === 'gvisor' ? 'with gVisor' : 'containers without rights'}, made of ${boxImageOf(this.around)}. Their log is ${this.place.show(LOG)}`
  }

  /** Returns when a program of ours has tried from inside a box to get out, and could not. */
  async start(signal: AbortSignal): Promise<void> {
    const image = boxImageOf(this.around)
    const [address, gvisor] = await Promise.all([this.engine(), this.gvisor(), this.docker.need(image, `Name another one with ${BOX_IMAGE_VARIABLE}`)])
    signal.throwIfAborted()
    for (let tries = 1; ; tries++) {
      this.port = await freePort(this.port)
      const { file, args, env, listen, socket } = await this.launcher.boxes(SETTINGS, this.port, address, { [BOXES_KEY]: this.key })
      const settings = {
        listen,
        key: { env: BOXES_KEY },
        image,
        docker: { address: socket, gvisor: gvisor ?? false },
        name: `dev-${this.place.keys.id}`,
        most: Math.min(8, Math.max(2, availableParallelism())),
        endsWithInput: true,
      }
      await writeWhole([{ path: this.place.path(SETTINGS), bytes: new TextEncoder().encode(`${JSON.stringify(settings, null, 2)}\n`) }], 'replace', () => this.place.show(SETTINGS))
      // nothing secret stands in it, and in a container somebody without any rights reads it
      chmodSync(this.place.path(SETTINGS), 0o644)
      await writeWhole([{ path: this.place.path(LOG), bytes: new Uint8Array(), secret: true }], 'replace', () => this.place.show(LOG))
      const child = startChild(file, args, { env, log: this.place.path(LOG) })
      this.child = child
      const why = await this.untilReady(child, signal)
      if (why === null) {
        void child.ended.then(() => {
          if (!this.isStopping) this.isGone(`The service that makes sealed boxes ended by itself${this.lastWords()}. All of its log is in ${this.place.show(LOG)}.`)
        })
        return
      }
      await this.stopChild()
      signal.throwIfAborted()
      // another folder took it in the same moment
      if (tries < MOST_PORTS && /the port \d+ is taken|port is already allocated|address already in use/.test(why)) continue
      throw problem('no_boxes', `The scripts of this package run in a sealed box, and this machine can make none: ${why.replace(/\.?$/, '.')} The log of the service is ${this.place.show(LOG)}. ${OWN_SERVICE}`)
    }
  }

  async stop(): Promise<void> {
    this.isStopping = true
    await this.stopChild()
  }

  private async stopChild(): Promise<void> {
    await this.child?.stop(STOP_MS)
    this.child = null
    await this.docker.remove(containerOf(this.place, 'boxes'))
  }

  /** Null when it is ready, or else why it is not. */
  private async untilReady(child: Child, signal: AbortSignal): Promise<string | null> {
    for (const end = performance.now() + READY_MS; performance.now() < end && !signal.aborted; await new Promise((resolve) => setTimeout(resolve, 100))) {
      if (child.hasEnded()) return child.notBegun() ?? (this.lastWords().replace(/^: /, '') || 'its service ended by itself')
      const answer = await ask(`${this.link.address}/v1/state`, { authorization: `Bearer ${this.key}` })
      if (answer?.status !== 200) continue
      const { way, why, hasTried } = JSON.parse(answer.text) as State
      this.way = way
      if (way !== null) return null
      if (hasTried) return why ?? 'its service does not say why'
    }
    return `its service was not ready after ${READY_MS / 1000} seconds`
  }

  private lastWords(): string {
    const words = lastWords(this.launcher.words(readFileSync(this.place.path(LOG), 'utf8')))
    return words === '' ? '' : `: ${words}`
  }

  /** Where Docker is, for a program of this machine: the one that `docker` itself asks. */
  private async engine(): Promise<string> {
    const { exit, out } = await this.docker.ask(['context', 'inspect', '--format', '{{.Endpoints.docker.Host}}'])
    return (exit === 0 && out.trim()) || 'unix:///var/run/docker.sock'
  }

  private async gvisor(): Promise<string | null> {
    const { exit, out } = await this.docker.ask(['info', '--format', '{{json .Runtimes}}'])
    return exit === 0 && /"runsc"\s*:/.test(out) ? 'runsc' : null
  }
}
