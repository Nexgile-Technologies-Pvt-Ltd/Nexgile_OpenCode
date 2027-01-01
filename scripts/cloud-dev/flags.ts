/** Command-line flags of `scripts/cloud-dev.ts` (OPS-01 step 4). */

export type Command = 'up' | 'down' | 'reset' | 'status' | 'doctor' | 'webhook' | 'help'

export interface Flags {
  command: Command
  only?: string[]
  noWeb: boolean
  /** `tests`: the development version in a few files, for the browser tests (`bun run web:build:tests`). */
  web: 'dev' | 'dist' | 'tests'
  github: 'fake' | 'app'
  /** RUN-19: `--gitlab=fake` starts the fake GitLab on its port (off by default). */
  gitlab: 'off' | 'fake'
  llm: 'fake' | 'real'
  profiles: string[]
  detach: boolean
  yes: boolean
  /** `webhook <event>` */
  event?: string
  /** `webhook push --repo owner/name` */
  repo?: string
}

export class FlagError extends Error {}

const COMMANDS: Command[] = ['up', 'down', 'reset', 'status', 'doctor', 'webhook', 'help']

function oneOf<T extends string>(flag: string, value: string | undefined, allowed: readonly T[]): T {
  if (value && (allowed as readonly string[]).includes(value)) return value as T
  throw new FlagError(`${flag} takes ${allowed.join(' or ')} (got ${value === undefined ? 'nothing' : JSON.stringify(value)})`)
}

export function parseFlags(argv: string[]): Flags {
  const flags: Flags = { command: 'up', noWeb: false, web: 'dev', github: 'fake', gitlab: 'off', llm: 'fake', profiles: [], detach: false, yes: false }
  const rest = [...argv]
  if (rest[0] && !rest[0].startsWith('-')) {
    const command = rest.shift()!
    if (!(COMMANDS as string[]).includes(command)) throw new FlagError(`unknown command "${command}" (use ${COMMANDS.join(', ')})`)
    flags.command = command as Command
  }
  if (flags.command === 'webhook') {
    if (!rest[0] || rest[0].startsWith('-')) throw new FlagError('webhook needs an event, for example `bun run cloud:dev webhook installation.created`')
    flags.event = rest.shift()!
  }
  for (let i = 0; i < rest.length; i++) {
    const arg = rest[i]!
    const [name, inline] = arg.includes('=') ? [arg.slice(0, arg.indexOf('=')), arg.slice(arg.indexOf('=') + 1)] : [arg, undefined]
    const value = () => inline ?? rest[++i]
    switch (name) {
      case '--only': {
        const ids = (value() ?? '').split(',').map(s => s.trim()).filter(Boolean)
        if (ids.length === 0) throw new FlagError('--only needs service ids, for example --only=platform-api,web')
        flags.only = ids
        break
      }
      case '--no-web': flags.noWeb = true; break
      case '--web': flags.web = oneOf('--web', value(), ['dev', 'dist', 'tests'] as const); break
      case '--github': flags.github = oneOf('--github', value(), ['fake', 'app'] as const); break
      case '--gitlab': flags.gitlab = oneOf('--gitlab', value(), ['fake', 'off'] as const); break
      case '--llm': flags.llm = oneOf('--llm', value(), ['fake', 'real'] as const); break
      case '--profile': {
        const names = (value() ?? '').split(',').map(s => s.trim()).filter(Boolean)
        if (names.length === 0) throw new FlagError('--profile needs a Compose profile name, for example --profile=otel')
        flags.profiles.push(...names)
        break
      }
      case '--detach': flags.detach = true; break
      case '--yes': case '-y': flags.yes = true; break
      case '--repo': {
        const repo = value()
        if (!repo || !/^[\w.-]+\/[\w.-]+$/.test(repo)) throw new FlagError('--repo takes owner/name, for example --repo acme-dev/specs-demo')
        flags.repo = repo
        break
      }
      case '--help': case '-h': flags.command = 'help'; break
      default:
        throw new FlagError(`unknown option ${arg} (see \`bun run cloud:dev help\`)`)
    }
  }
  return flags
}

export const HELP = `Local cloud stack (OPS-01). Docs: docs/cloud/local-stack.md

  bun run cloud:dev               start everything (doctor, .env.local, containers, migrations,
                                  host services, seeds), then follow the logs; Ctrl+C stops the
                                  host services, containers keep running
  bun run cloud:dev --detach      the same, but exit after the ready table (stop with cloud:down)
  bun run cloud:down              stop host services and containers (data kept)
  bun run cloud:reset [--yes]     delete all local cloud data, then start again
  bun run cloud:status            health of every started service (exit 0 when all healthy)
  bun run cloud:doctor            check the prerequisites
  bun run cloud:dev webhook <event> [--repo owner/name]
                                  ask the fake GitHub to send a webhook (installation.created, push, ...)

Options of cloud:dev and cloud:reset:
  --only=<ids>       start only these host services (and what they depend on):
                     fake-github, fake-gitlab, fake-llm, dev-oidc, platform-api, web, runner
  --no-web           do not start the web app
  --web=dev|dist|tests
                     Vite dev server (default), the production build served by web:serve, or the
                     build for the browser tests: the development version in a few files
  --github=fake|app  the fake GitHub (default) or your own test GitHub App
  --gitlab=fake|off  start the fake GitLab on https://localhost:4111 (off by default)
  --llm=fake|real    configure the host runner with the fake model (default), or nothing
  --profile=<name>   turn on a Compose profile of infra/compose.yaml (for example otel)
`
