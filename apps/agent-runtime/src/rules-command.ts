/**
 * `rules status`, `rules take`, `rules studio` and `rules end`: the rules of the whole organisation (SAF-1), for whoever may use the server. For a
 * company without a connection to Studio, and for the day on which nobody can sign in. The Runtime may run meanwhile, and works with it within seconds.
 */
import { readFileSync, statSync } from 'node:fs'
import { parseArgs } from 'node:util'
import { RULES_FILE_MOST_BYTES } from '@nexgile/agent-spec/content-rules'
import { systemClock } from '@nexgile/agent-runtime/clock'
import { useKeyOfPrograms } from '@nexgile/agent-runtime/keys'
import { OrganizationRules, type RulesActor } from '@nexgile/agent-runtime/organization-rules'
import { openStore } from '@nexgile/agent-runtime/store'
import { hasFeature } from './features.ts'
import { loginName } from './login.ts'
import type { Output } from './main.ts'
import type { Environment } from './models-part.ts'
import { objectsForCommand } from './objects-part.ts'
import type { Settings } from './settings.ts'
import { createStudioTrust } from './studio-trust-part.ts'

export const RULES_USAGE = `Usage: rules status                                    says which version of the rules of the organization holds here, and what of it does not
       rules take --file <file>                        takes a signed version from its file
       rules studio --takes <yes|no> --reason <why>    decides whether new versions of Studio come in by themselves
       rules end --reason <why>                        the version holds no more, and that of another organization can come
Each takes --settings <file>. All but status take --by <your name>; without it, the login on this machine is noted.`

const text = { type: 'string' } as const
const OPTIONS = { status: { settings: text }, take: { settings: text, by: text, file: text }, studio: { settings: text, by: text, takes: text, reason: text }, end: { settings: text, by: text, reason: text } } as const

export type RulesCommand = { settings?: string } & ({ what: 'status' } | { what: 'take'; file: string; by: string } | { what: 'studio'; takes: boolean; reason: string; by: string } | { what: 'end'; reason: string; by: string })

/** Null: this is no such command. */
export function readRulesCommand(args: string[]): RulesCommand | null {
  const [what, ...rest] = args
  if (what === undefined || !Object.hasOwn(OPTIONS, what)) return null
  let values: Record<string, string | undefined>
  try {
    values = parseArgs({ args: rest, options: OPTIONS[what as keyof typeof OPTIONS], allowPositionals: false }).values as typeof values
  } catch {
    return null
  }
  if (Object.values(values).some((value) => value?.trim() === '')) return null
  const { settings, file, takes, reason, by = loginName() } = values
  const common = settings === undefined ? {} : { settings }
  if (what === 'status') return { what, ...common }
  if (what === 'take') return file === undefined ? null : { what, file, by, ...common }
  if (reason === undefined || reason.length > 2000) return null
  if (what === 'end') return { what, reason, by, ...common }
  return takes === 'yes' || takes === 'no' ? { what: 'studio', takes: takes === 'yes', reason, by, ...common } : null
}

/** Runs the command; the answer is the exit code. 1: it was refused, or there is nothing to do. */
export async function rulesCommand(command: RulesCommand, settings: Settings, output: Output, env: Environment): Promise<number> {
  const store = await openStore({ url: settings.database.url, objects: (await objectsForCommand(settings, env)).values, connections: Math.min(settings.database.connections, 2) })
  try {
    const say = (event: string, details: Record<string, string | number | null>): void => {
      if (event === 'organization_rules_not_ours' || event === 'studio_trust_not_ours') output.err(`A row in the database is not of this Runtime and counts for nothing: ${String(details.why)}.`)
    }
    const { studioTrust: pageKeys } = await createStudioTrust({ settings, store, clock: systemClock, log: { info: () => {}, warn: (event, fields = {}) => say(event, fields as Record<string, string | number | null>) } })
    const rules = new OrganizationRules({ store, clock: systemClock, keys: settings.encryptionKeys, trusted: settings.releases.keys, pageKeys, servers: settings.checks, fileTakes: settings.studio?.contentRules ?? null, hasJudge: () => true, sortsTopics: () => true, holdsSentences: (area) => hasFeature(settings, area, 'answer_sources'), holdsTopics: (area) => hasFeature(settings, area, 'organization_rules'), log: { info: () => {}, warn: say } })
    await rules.look()
    if (command.what === 'status') return status(rules, settings, output)
    await useKeyOfPrograms(store, settings.encryptionKeys)
    const by: RulesActor = { kind: 'server', name: command.by }
    switch (command.what) {
      case 'take': {
        const file = readFile(command.file)
        if (typeof file === 'string') {
          output.err(file)
          return 1
        }
        const result = await rules.take(file, by)
        if (result.kind === 'refused') {
          output.err(`Not taken (${result.reason}): ${result.message}`)
          return 1
        }
        output.out(result.kind === 'taken' ? `Taken: version ${result.number} holds in every area of this Runtime. A Runtime that runs works with it within seconds.` : `Version ${result.number} holds here already.`)
        return status(rules, settings, output)
      }
      case 'studio':
        if (!(await rules.choose(command.takes, by, command.reason))) {
          output.err(`The settings file decides this: "studio.contentRules" is ${settings.studio!.contentRules}.`)
          return 1
        }
        output.out(command.takes ? 'New versions of Studio come in by themselves from now on.' : 'New versions of Studio do not come in any more. The one that holds goes on holding.')
        return 0
      case 'end':
        if (!(await rules.end(by, command.reason))) {
          output.err('No version holds here.')
          return 1
        }
        output.out('Ended: every area has only the rules of its own now, and the next version can be of any organization and have any number.')
        if (rules.now.takes) output.out('New versions of Studio still come in by themselves. To end that too: rules studio --takes no --reason <why>, or "studio.contentRules: false" in the settings file.')
        return 0
    }
  } finally {
    await store.close()
  }
}

/** The bytes, or why there are none. */
function readFile(path: string): Uint8Array | string {
  try {
    if (statSync(path).size > RULES_FILE_MOST_BYTES) return `${path} is too large for a version of the rules of an organization.`
    return new Uint8Array(readFileSync(path))
  } catch (err) {
    return `${path} cannot be read (${String((err as { code?: unknown }).code ?? 'unknown error')}).`
  }
}

/** 0: a version holds, with everything that stands in it. 1: none does, or not all of it. */
function status({ now, held }: Pick<OrganizationRules, 'now' | 'held'>, settings: Settings, output: Output): number {
  const { takes, isLocked, taken, choice } = now
  if (!held || !taken) output.out('No version of the rules of an organization holds here. Every area has only the rules of its own.')
  else {
    const { number, organization, time, reason, written_by, approved_by, digest } = held.version
    output.out(`Version ${number} of the rules of ${JSON.stringify(organization.name)} holds in every area. Approved on ${time} by ${approved_by}, written by ${written_by.join(', ')}: ${JSON.stringify(reason)}`)
    output.out(`Taken on ${taken.at.toISOString()} ${taken.by === 'studio' ? 'from Studio' : `by ${taken.by}`}. SHA-256 of what was signed: ${digest}`)
  }
  if (settings.studio) output.out(takes === null ? 'Nobody has decided whether new versions of Studio come in by themselves.' : `New versions of Studio ${takes ? 'come' : 'do not come'} in by themselves${isLocked ? ', as the settings file says' : choice ? `, as ${choice.by} decided on ${choice.at.toISOString()}: ${JSON.stringify(choice.reason)}` : ''}.`)
  for (const { what, why } of held?.notHeld ?? []) output.err(`Does not hold here: ${what} (${why}).`)
  return held && held.notHeld.length === 0 ? 0 : 1
}
