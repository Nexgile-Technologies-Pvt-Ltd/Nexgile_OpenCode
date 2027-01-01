/**
 * INPUT_NOT_SENT: a field that an action or a read asks for, and that its call never sends. A call that says itself what it sends, such as
 * one with a "body", sends nothing else. A person approves an amount then that the system never hears of.
 */
import type { AppActionFacts } from '../apps/index.ts'
import type { Place, PlaceCheck } from '../places/index.ts'
import { isAboutAction, policyHeads, wordIn } from '../policy/index.ts'
import { addressFields } from '../mcp/resource.ts'
import { pathFields } from '../schema/calls.ts'
import { filePath, GIT_INPUT, isAppCall, isFileCall, isGitCall, type Action, type Read } from '../schema/index.ts'
import { PERSON_PARAMETER, readQuery } from '../schema/query.ts'
import type { Add } from './finding.ts'
import type { Known } from './known.ts'

/** What decides about an action by its input. A policy does too, and is no place of the file. */
const DECIDES: Readonly<Record<string, string>> = { limit: 'the limit', approval: 'the approval' }

interface Seen {
  /** The fields of the input that a place of "call" names. */
  sent: Set<string>
  /** By the fields: what decides by them. */
  decides: Map<string, Set<string>>
  /** The fields of the key and of the check afterwards. One that is there for them alone is not forgotten, or the check finds it at the first run. */
  others: Set<string>
  /** A mistake in the call is said by itself. A field that it only spells wrong is not forgotten. */
  isWrong: boolean
}

export class Unsent {
  private readonly seen = new Map<string, Seen>()
  private readonly known: Known
  private readonly add: Add

  constructor(known: Known, add: Add) {
    this.known = known
    this.add = add
  }

  private of(file: string): Seen {
    const seen = this.seen.get(file) ?? { sent: new Set(), decides: new Map(), others: new Set(), isWrong: false }
    this.seen.set(file, seen)
    return seen
  }

  /** Takes each place of an action and of a read, as `checkExpressions` finds them. */
  see({ file, path }: Place & { file: string }, { references, errors }: PlaceCheck): void {
    if (!file.startsWith('ontology/actions/') && !file.startsWith('ontology/reads/')) return
    const part = String(path[0])
    const seen = this.of(file)
    const isCall = part === 'call'
    if (isCall && errors.length > 0) seen.isWrong = true
    for (const { reference } of references) {
      const field = reference.root === 'input' ? reference.path[0] : undefined
      if (field === undefined) continue
      if (isCall) seen.sent.add(field)
      else if (DECIDES[part]) seen.decides.set(field, (seen.decides.get(field) ?? new Set()).add(DECIDES[part]))
      else seen.others.add(field)
    }
  }

  /** Runs after every place was seen. */
  check(): void {
    for (const read of Object.values(this.known.pkg.reads)) this.entry(filePath('reads', read.id), read)
    for (const action of Object.values(this.known.pkg.actions)) this.entry(filePath('actions', action.id), action)
  }

  /** Whether a policy about this action or read names the field. */
  private inPolicy(id: string, name: string): boolean {
    return Object.values(this.known.pkg.policies).some((text) => {
      const heads = policyHeads(text)
      return heads.ok && heads.policies.some((head, index) => isAboutAction(head, id) && wordIn(text.slice(heads.policies[index - 1]?.end ?? 0, head.end), name) >= 0)
    })
  }

  private entry(file: string, entry: Read | Action): void {
    const said = whatIsSent(entry.call, this.known.appAction(entry))
    if (!said) return
    const { sent, decides, others, isWrong } = this.of(file)
    const { properties } = entry.input
    if (isWrong || (!isAppCall(entry.call) && !isGitCall(entry.call) && said.fields.some((name) => !Object.hasOwn(properties, name)))) return
    // without "with", the read of the check takes the fields of the same name
    const byName = 'check' in entry && entry.check.with === undefined ? Object.keys(this.known.read(entry.check.read)?.input.properties ?? {}) : []
    for (const name of Object.keys(properties)) {
      if (sent.has(name) || said.fields.includes(name)) continue
      const by = [...(decides.get(name) ?? []), ...(this.inPolicy(entry.id, name) ? ['a policy'] : [])]
      if (by.length === 0 && (others.has(name) || byName.includes(name))) continue
      const then =
        !('check' in entry) ? ', so the answer is the same for each value of it.'
        : by.length === 0 ? ', so the system never hears of it.'
        : `. ${inSentence(by)} ${by.length === 1 ? 'looks' : 'look'} at it, and the system can do something else than what is allowed.`
      this.add({
        code: 'INPUT_NOT_SENT', file, path: ['input', 'properties', name],
        message: `The call never sends "${name}"${then}`,
        fix: `${said.how(name)} in ${file}, or take "${name}" out of "input".`,
      })
    }
  }
}

/** `The limit, the approval and a policy` */
function inSentence(names: readonly string[]): string {
  const text = names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`
  return text.charAt(0).toUpperCase() + text.slice(1)
}

/** The fields that the call names without an expression, and how it names one. Null: all of the input is sent. `app`: what a ready connection asks for. */
function whatIsSent(call: Read['call'] | Action['call'], app: AppActionFacts | undefined): { fields: readonly string[]; how(name: string): string } | null {
  const into = (place: string) => (name: string) => `Write "\${input.${name}}" into "${place}" of "call"`
  if ('method' in call) {
    const place = call.soap !== undefined ? 'body" of "soap' : (['xml', 'body', 'query'] as const).find((name) => call[name] !== undefined)
    if (place === undefined) return null
    return { fields: pathFields(call.path), how: into(place) }
  }
  // what has the same name goes in by itself. A call that nobody knows is said by itself
  if (isAppCall(call)) return app ? { fields: Object.keys(app.input.properties), how: into('values') } : null
  if ('resource' in call) return { fields: addressFields(call.resource), how: (name) => `Write "{${name}}" into "resource" of "call"` }
  if ('prompt' in call) return call.values === undefined ? null : { fields: [], how: into('values') }
  if ('skill' in call) return { fields: [], how: into(call.message === undefined ? 'data' : 'message') }
  if ('columns' in call) return { fields: [], how: (name) => `Compare a column with "\${input.${name}}" in "where" of "call"` }
  if ('values' in call) return { fields: [], how: into('values') }
  if ('search' in call) return { fields: [], how: into('search') }
  if ('ask_facts' in call) return { fields: [], how: into('ask_facts') }
  if ('ask_web' in call) return { fields: [], how: into('ask_web') }
  if ('page' in call) return { fields: [], how: into('about') }
  if ('browse' in call) return { fields: [], how: into('steps') }
  // the names of its fields are fixed, and each of them has its place at the server
  if (isGitCall(call)) {
    const fields = [...Object.keys(GIT_INPUT[call.git].needed), ...Object.keys(GIT_INPUT[call.git].possible)]
    return { fields, how: () => `Give it the name of a field that "${call.git}" takes (${fields.join(', ')})` }
  }
  if (isFileCall(call)) return { fields: [], how: into('files_in' in call ? 'files_in' : 'fetch' in call ? 'fetch' : 'put' in call ? 'name" or "into' : 'make_folder' in call ? 'make_folder' : 'remove_file') }
  if ('query' in call) return { fields: [...readQuery(call.query as string).parameters.keys()].filter((name) => name !== PERSON_PARAMETER), how: (name) => `Write ":${name}" into "query" of "call"` }
  return null
}
