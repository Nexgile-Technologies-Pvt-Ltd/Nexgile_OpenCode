/** Docker as `dev` uses it: containers that end with the program that started them, and one volume for the data of a folder. */
import { startOf } from '@nexgile/agent-spec/cut'
import type { Surroundings } from '../command.ts'
import { CommandError, EXIT } from '../exit.ts'
import { count } from '../text.ts'
import { runToEnd, type Ended } from './child.ts'

/** `docker ps --filter label=nexgile-agents.dev` shows everything that `dev` has started. */
const LABEL = 'nexgile-agents.dev'

const problem = (code: string, message: string): CommandError => new CommandError(EXIT.problem, code, message)

/** The last words of Docker after each command that failed. They say nothing of the reason, which stands above them. */
const SEE_HELP = /^Run 'docker .*--help' for more information$/

/** The line of a log that says most, for a message of one line. */
export function lastWords(log: string): string {
  const lines = log.trim().split('\n').filter((line) => line.trim() !== '' && !SEE_HELP.test(line.trim()))
  return startOf((lines.findLast((line) => /\b(?:fatal|panic|error)\b/i.test(line)) ?? lines.at(-1) ?? '').trim(), 500)
}

export interface Docker {
  /** Runs one command of Docker to its end. */
  ask(args: readonly string[], more?: { env?: Record<string, string> }): Promise<Ended>
  /** Downloads the image when it is not here. Says for how long, because the first start takes that time and no other. `otherwise`: what helps when it cannot. */
  need(image: string, otherwise?: string): Promise<void>
  /** Takes away a container that was left over. This and `forget` also work after Ctrl+C. */
  remove(name: string): Promise<void>
  /** Deletes a volume, with everything in it. */
  forget(volume: string): Promise<void>
  /** What marks a container of this folder. */
  labels: string[]
}

export type DockerNeed = 'boxes' | 'database' | 'runtime'
const NEEDS: Record<DockerNeed, string> = { boxes: 'a sealed box for the scripts of this package', database: 'a database', runtime: 'a Runtime' }
const WITHOUT: Record<DockerNeed, string> = {
  boxes: 'name a service that makes sealed boxes below "boxes" in .nexgile-dev.yaml (docs/agents/sealed-box.md)',
  database: 'give the address of a PostgreSQL 16 with --database',
  runtime: 'start the Runtime as a program with --program',
}

/** What stands in the way, in words. The message of Docker itself is different on each system. */
function whyNot({ isMissing, error }: Ended, needs: readonly DockerNeed[]): CommandError {
  const or = `or ${needs.map((need) => WITHOUT[need]).join(', and ')}`
  if (isMissing) return problem('no_docker', `There is no Docker on this machine, and this command needs ${needs.map((need) => NEEDS[need]).join(' and ')}. Install Docker (https://docs.docker.com/get-started/get-docker/), ${or}.`)
  if (/permission denied/i.test(error)) return problem('no_docker', `Docker is here, and you may not use it: ${lastWords(error)}. On Linux, add yourself to the group "docker" and sign in again, ${or}.`)
  return problem('no_docker', `Docker is installed and not started: ${lastWords(error)}. Start it (Docker Desktop, or "sudo systemctl start docker"), ${or}.`)
}

export async function openDocker(id: string, env: Surroundings['env'], tell: (line: string) => void, signal: AbortSignal, needs: readonly DockerNeed[] = ['database']): Promise<Docker> {
  const ask: Docker['ask'] = (args, more = {}) => runToEnd('docker', args, { ...env, ...more.env }, { signal })
  const engine = await ask(['version', '--format', '{{.Server.Version}}'])
  if (engine.exit !== 0) throw whyNot(engine, needs)
  return {
    ask,
    labels: ['--label', `${LABEL}=${id}`],
    async need(image, otherwise) {
      if ((await ask(['image', 'inspect', '--format', '{{.Id}}', image])).exit === 0) return
      tell(`Downloading ${image}, once ...`)
      const begin = performance.now()
      const pulled = await ask(['pull', '--quiet', image])
      if (signal.aborted) return
      if (pulled.exit !== 0) throw problem('no_image', `Docker could not download ${image}: ${lastWords(pulled.error).replace(/\.?$/, otherwise === undefined ? '$&' : `. ${otherwise}.`)}`)
      tell(`Downloaded ${image} in ${count(Math.max(1, Math.round((performance.now() - begin) / 1000)), 'second')}.`)
    },
    async remove(name) {
      await runToEnd('docker', ['rm', '--force', name], env)
    },
    async forget(volume) {
      const { exit, error } = await runToEnd('docker', ['volume', 'rm', '--force', volume], env)
      if (exit !== 0) throw problem('not_deleted', `Docker could not delete the volume ${volume}: ${lastWords(error)}`)
    },
  }
}
