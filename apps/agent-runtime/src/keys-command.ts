/**
 * `keys list` and `keys renew`: for whoever changes a key of the setting `encryptionKeys`, because its time is over or because it has leaked
 * (RTM-8, #1643). They need the settings and the database and nothing else. docs/agents/change-secrets.md is the guide.
 */
import { parseArgs } from 'node:util'
import { checkKeys, firstOf, type KeyInUse, type KeyNeed, type KeyProblem, keysInUse, type KeysOptions, type NotOpened, renewOnce, STAYS, takeFirstKey } from '@nexgile/agent-runtime/keys'
import { openStore } from '@nexgile/agent-runtime/store'
import type { Output } from './main.ts'
import type { Environment } from './models-part.ts'
import { objectsForCommand } from './objects-part.ts'
import type { Settings } from './settings.ts'
import { refreshPlace } from './sign-in/checks.ts'
import { open, seal } from './sign-in/sealed.ts'

export const KEYS_USAGE = `Usage: keys list     what still needs each key of "encryptionKeys", and which one can go
       keys renew    encrypts everything anew with the first key, while the programs work
Each takes --settings <file> too. No key is ever shown.`

export interface KeysCommand {
  what: 'list' | 'renew'
  settings?: string
}

/** Null: this is no such command. */
export function readKeysCommand(args: string[]): KeysCommand | null {
  const [what, ...rest] = args
  if (what !== 'list' && what !== 'renew') return null
  try {
    const { settings } = parseArgs({ args: rest, options: { settings: { type: 'string' } }, allowPositionals: false }).values
    return settings === '' ? null : { what, ...(settings !== undefined && { settings }) }
  } catch {
    return null
  }
}

const number = (value: number): string => value.toLocaleString('en')
const NAMES: Record<KeyNeed, [one: string, more: string]> = {
  case: ['case', 'cases'],
  hidden_value: ['hidden value', 'hidden values'],
  secret: ['secret of a connection', 'secrets of connections'],
  connection_check: ['check of a connection', 'checks of connections'],
  account: ['account that a person has connected', 'accounts that people have connected'],
  worker_call: ['call of a function', 'calls of functions'],
  channel_text: ['message of a chat program', 'messages of chat programs'],
  file: ['file that began a run', 'files that began runs'],
  outside_link: ['link of somebody outside the company', 'links of people outside the company'],
  run_question: ['question about runs', 'questions about runs'],
  event_message: ['message of an event', 'messages of events'],
  guard_map: ['talk of a program that asks for checks', 'talks of programs that ask for checks'],
  person_request: ['request of a person about their data', 'requests of people about their data'],
  start_list: ['list of starts that waits', 'lists of starts that wait'],
  run_file: ['list of runs that somebody has saved', 'lists of runs that somebody has saved'],
  document_record: ['record that a document names', 'records that documents name'],
  source_marker: ['place in a document system where the next reading begins', 'places in document systems where the next readings begin'],
  session: ['session of a person', 'sessions of people'],
  studio: ['connection with Studio', 'connections with Studio'],
  studio_trust: ['decision about Studio and its keys', 'decisions about Studio and its keys'],
  organization_rules: ['change of the rules of the organization', 'changes of the rules of the organization'],
  setting: ['change of a setting', 'changes of settings'],
  class_print: ['text with a class that is known again by its parts', 'texts with a class that are known again by their parts'],
  forgotten_action: ['action of a deleted record', 'actions of deleted records'],
  signed_list: ['signed list of the record', 'signed lists of the record'],
}
type Needs = KeyInUse['needs']
const sum = (needs: Needs, which: (need: KeyNeed) => boolean): number => Object.entries(needs).reduce((all, [need, count]) => all + (which(need as KeyNeed) ? count : 0), 0)
const isEncrypted = (need: KeyNeed): boolean => !STAYS.includes(need)

/** "412 cases, 1 connection with Studio and 17 signed lists of the record" */
export function sayNeeds(needs: Needs): string {
  const parts = (Object.keys(NAMES) as KeyNeed[]).flatMap((need) => (needs[need] ? [`${number(needs[need])} ${NAMES[need][needs[need] === 1 ? 0 : 1]}`] : []))
  return parts.length < 2 ? parts.join('') : `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}`
}

/** Why a program does not start with these keys, for whoever wrote the settings. */
export function sayKeyProblem(problem: KeyProblem): string {
  const name = JSON.stringify(problem.name)
  if (problem.kind === 'other') return `has another key under the name ${name} than before, and it does not open what that one has encrypted. Give the new key a name of its own, and put the old one back behind it`
  if (Object.keys(problem.needs).length === 0) return `lacks the key ${name}. Another program that works now encrypts with it. Put it in, also when only this program shall have other settings`
  const { forgotten_action: actions = 0 } = problem.needs
  return `lacks the key ${name}. ${sayNeeds(problem.needs)} ${sum(problem.needs, () => true) === 1 ? 'needs' : 'need'} it. Put it back behind the others: there it does no harm, also when it has leaked. If nobody has it any more, write { id: ${problem.name}, lost: true }: then what it has encrypted can never be read again${actions > 0 ? ', and one of these actions could be done a second time' : ''}`
}

/** Runs the command; the answer is the exit code. 1: something needs a key that is not there, or could not be encrypted anew. */
export async function keysCommand({ what }: KeysCommand, settings: Settings, output: Output, env: Environment): Promise<number> {
  const { values: objects } = await objectsForCommand(settings, env)
  const store = await openStore({ url: settings.database.url, objects, connections: Math.min(settings.database.connections, 4) })
  try {
    const { encryptionKeys: keys } = settings
    const options: KeysOptions = { store, keys }
    if (what === 'renew') return await renew(options, output)
    const found = await keysInUse(options)
    for (const line of found.flatMap(linesOf)) output.out(line)
    return found.some(({ place, needs }) => place === 'missing' && sum(needs, () => true) > 0) ? 1 : 0
  } finally {
    await store.close()
  }
}

function linesOf({ name, place, needs }: KeyInUse): string[] {
  const [encrypted, all] = [sum(needs, isEncrypted), sum(needs, () => true)]
  const needed = all === 0 ? [] : [`    ${sayNeeds(needs)}`]
  if (name === null) return ['A key that no program has had since the database keeps a list of them:', ...needed]
  switch (place) {
    case 'first':
      return [`${name}: the first key. It encrypts what is new.`, ...needed]
    case 'next':
      return [`${name}: the first key. It encrypts nothing yet, because not every program that works now has it. It begins by itself when they all have.`, ...needed]
    case 'still_first':
      return [`${name}: encrypts what is new until then.`, ...needed]
    case 'behind':
      if (all === 0) return [`${name}: nothing needs it any more. Take it out of the settings.`]
      return [`${name}: ${encrypted > 0 ? 'opens what is older. "keys renew" encrypts that anew with the first key.' : 'nothing is encrypted with it any more. It stays in the settings for the rest, and does no harm there.'}`, ...needed]
    case 'lost':
      return [`${name}: lost, as the settings say.${all === 0 ? ' Nothing needs it any more: take the line out of the settings.' : ' What it has encrypted cannot be read.'}`, ...needed]
    case 'missing':
      return [`${name}: is not in the settings, and something needs it. No program starts like this.`, ...needed]
  }
}

/** Looks so often whether something is left, half a second apart. After that, a program encrypts with an old key, or holds something for long. */
const MOST_ROUNDS = 20

async function renew(options: KeysOptions, output: Output): Promise<number> {
  const { store, keys } = options
  const others = (await checkKeys(options)).filter(({ kind }) => kind === 'other')
  for (const problem of others) output.err(`encryptionKeys: ${sayKeyProblem(problem)}`)
  if (others.length > 0) return 1
  // else the programs could not open what they find
  const found = await takeFirstKey(options)
  if (found.kind !== 'ready') {
    const [who, what] = found.kind === 'waits' ? [`These programs work now and do not have the first key ${JSON.stringify(firstOf(keys))}`, found.programs] : ['Another program encrypts with keys that these settings lack', found.names]
    output.err(`${who}: ${what.join(', ')}. Put the same settings into every program, start them again, and give the command then.`)
    return 1
  }
  const first = JSON.stringify(keys.current)

  let [all, said] = [0, performance.now()]
  const notOpened = new Map<string, NotOpened>()
  for (let round = 1; ; round++) {
    notOpened.clear()
    const before = all
    all += await renewOnce({ store, keys, renewSession: (id, sealed) => sessionAnew(options, id, sealed) }, {
      notOpened: (one) => void notOpened.set(`${one.areaId} ${one.use} ${one.id}`, one),
      progress: (renewed) => {
        if (performance.now() - said < 10_000) return
        said = performance.now()
        output.err(`${number(before + renewed)} encrypted anew`)
      },
    })
    const left = (await keysInUse(options)).filter(({ place }) => place === 'behind').reduce((count, { needs }) => count + sum(needs, isEncrypted), 0)
    if (left <= notOpened.size) break
    if (round === MOST_ROUNDS) {
      output.err(`${number(left - notOpened.size)} are still encrypted with an old key. A program holds them, or still has an old key as its first one. Look at the settings of every program, and give the command again.`)
      break
    }
    await Bun.sleep(500)
  }

  output.out(all === 0 ? `Nothing was left to encrypt anew with the key ${first}.` : `${number(all)} encrypted anew with the key ${first}.`)
  for (const { areaId, use, id } of [...notOpened.values()].slice(0, 20)) output.err(`Does not open, and stays as it is, because somebody changed it in the database: the ${NAMES[use][0]} ${id}${areaId === null ? '' : ` in the area ${areaId}`}`)
  if (notOpened.size > 20) output.err(`and ${number(notOpened.size - 20)} more`)

  const rest = (await keysInUse(options)).filter(({ place }) => place !== 'first')
  for (const line of rest.flatMap(linesOf)) output.out(line)
  return rest.some(({ place, needs }) => place === 'missing' || (place === 'behind' && sum(needs, isEncrypted) > 0)) ? 1 : 0
}

function sessionAnew({ keys }: KeysOptions, id: string, sealed: Uint8Array): Uint8Array | null {
  const token = open(keys, refreshPlace(id), sealed)
  return token === null ? null : seal(keys, refreshPlace(id), token)
}
