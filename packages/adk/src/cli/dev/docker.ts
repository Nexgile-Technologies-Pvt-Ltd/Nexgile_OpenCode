/** Docker as `dev` uses it: containers that end with the program that started them, and one volume for the data of a folder. */
import type { Surroundings } from '../command.ts'
import { CommandError, EXIT } from '../exit.ts'
import { count } from '../text.ts'
import { runToEnd, type Ended } from './child.ts'

/** `docker ps --filter label=nexgile-agents.dev` shows everything that `dev` has started. */
const LABEL = 'nexgile-agents.dev'

const problem = (code: string, message: string): CommandError => new CommandError(EXIT.problem, code, message)

/** The line of a log that says most, for a message of one line. */
export function lastWords(log: string): string {
  const lines = log.trim().split('\n')
  return (lines.findLast((line) => /\b(?:fatal|panic|error)\b/i.test(line)) ?? lines.at(-1) ?? '').trim().slice(0, 500)
}

export interface Docker {
  /** Runs one command of Docker to its end. */
  ask(args: readonly string[], more?: { env?: Record<string, string> }): Promise<Ended>
  /** Downloads the image when it is not here. Says for how long, because the first start takes that time and no other. */
  need(image: string): Promise<void>
  /** Takes away a container that was left over. */
  remove(name: string): Promise<void>
  /** What marks a container of this folder. */
  labels: string[]
}

/** What stands in the way, in words. The message of Docker itself is different on each system. */
function whyNot({ isMissing, error }: Ended): CommandError {
  const or = 'or give the address of a PostgreSQL 16 with --database'
  if (isMissing) return problem('no_docker', `There is no Docker on this machine, and "dev" needs a database. Install Docker (https://docs.docker.com/get-started/get-docker/), ${or}.`)
  if (/permission denied/i.test(error)) return problem('no_docker', `Docker is here, and you may not use it: ${lastWords(error)}. On Linux, add yourself to the group "docker" and sign in again, ${or}.`)
  return problem('no_docker', `Docker is installed and not started: ${lastWords(error)}. Start it (Docker Desktop, or "sudo systemctl start docker"), ${or}.`)
}

export async function openDocker(id: string, env: Surroundings['env'], tell: (line: string) => void, signal: AbortSignal): Promise<Docker> {
  const ask: Docker['ask'] = (args, more = {}) => runToEnd('docker', args, { ...env, ...more.env }, { signal })
  const engine = await ask(['version', '--format', '{{.Server.Version}}'])
  if (engine.exit !== 0) throw whyNot(engine)
  return {
    ask,
    labels: ['--label', `${LABEL}=${id}`],
    async need(image) {
      if ((await ask(['image', 'inspect', '--format', '{{.Id}}', image])).exit === 0) return
      tell(`Downloading ${image}, once ...`)
      const begin = performance.now()
      const pulled = await ask(['pull', '--quiet', image])
      if (signal.aborted) return
      if (pulled.exit !== 0) throw problem('no_image', `Docker could not download ${image}: ${lastWords(pulled.error)}`)
      tell(`Downloaded in ${count(Math.max(1, Math.round((performance.now() - begin) / 1000)), 'second')}.`)
    },
    async remove(name) {
      // also after Ctrl+C
      await runToEnd('docker', ['rm', '--force', name], env)
    },
  }
}
