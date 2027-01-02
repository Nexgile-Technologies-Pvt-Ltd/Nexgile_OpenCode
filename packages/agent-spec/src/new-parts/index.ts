/**
 * What the format of a package got with the new parts of Studio (docs/agents/new-parts.md): its kinds of files and of steps, its fields, the
 * words that a field can have, and the forms of a place, each with the group whose switch says whether Studio offers it. A Runtime of before
 * refuses a package that has one of them, so nobody gets one by a press while its group is off. What a package has already shows in any
 * case, and can be changed.
 *
 * `__tests__/new-parts.test.ts` holds this list against the format: what is new there and is missing here fails.
 */
import { isCheckedNumber } from '../checked-numbers/index.ts'
import { parseExpression } from '../expr/index.ts'
import type { PackageFiles } from '../files/index.ts'
import { formAt, type FormField } from '../forms/index.ts'
import { partOfPath, type PartName, type StepKind, type StepPath } from '../schema/index.ts'

/** The groups of the plan, by the three letters of its epics: `studio.gaps.<group>` is their switch in Studio. */
export type StudioPartsGroup = 'cht' | 'chn' | 'kbs' | 'dat' | 'cnx' | 'fil' | 'mdl' | 'saf' | 'qua' | 'obs' | 'org' | 'opn' | 'flw' | 'sbx' | 'lib' | 'mem' | 'hst'
/** `map`: one company map over several sources. It is no group of Studio: the switch of the platform `cloud.company_map` says whether it is offered (#2424). */
export type NewPartsGroup = StudioPartsGroup | 'map'

/** The kinds of files that came with a new part. A kind that is not here was there before. */
export const GROUP_OF_PART = {
  python: 'sbx', javascript: 'sbx', skillFiles: 'lib', templates: 'fil', tables: 'dat', numbers: 'dat', examples: 'dat', judges: 'qua', personas: 'qua', wishes: 'qua', notes: 'flw', things: 'map', words: 'map', matches: 'map',
} as const satisfies Partial<Record<PartName, NewPartsGroup>>

/** The same for the kinds of steps. */
const GROUP_OF_STEP: Partial<Record<StepKind, NewPartsGroup>> = {
  data: 'flw', classify: 'flw', rank: 'flw', improve: 'flw', plan: 'flw', protect: 'flw', script: 'sbx', computer: 'sbx', workbench: 'sbx', remember: 'mem', 'keep-in-knowledge': 'kbs', 'write-file': 'fil',
}

/** The groups of new parts that are on for the person. */
export type GroupsOn = ReadonlySet<NewPartsGroup>

type Groups = NewPartsGroup | readonly NewPartsGroup[]

/**
 * By the kind of a file and the place in it. `*` stands for a name that a person chose and for a place in a list. A step stands in its flow
 * or in another step, and is `steps.*` in both. `call[search]` is a call that has the form "search".
 */
const FIELDS: Partial<Record<PartName, Readonly<Record<string, Groups>>>> = {
  // the sides of a link that goes across sources, and the rows of a table that lie in each other
  links: { inside: 'dat', 'from.thing': 'map', 'from.key_rule': 'map', 'to.thing': 'map', 'to.key_rule': 'map', missing: 'map', 'missing.beside': 'map', 'missing.no_number': 'map', company_map: 'map' },
  // the kind is new itself, and this field came later
  numbers: { looks_back: 'map', tax: 'map', rates: 'map', thing: 'map', company_map: 'map' },
  manifest: { content_rules: 'saf', keep_files: 'fil' },
  agents: {
    always_read: 'lib', calculate: 'sbx', chat: 'cht', languages: 'saf', lists: 'flw', 'memory.propose': 'mem', model_labels: 'mdl', open_to: 'flw', prompts: 'cnx', sign_of_life: 'lib', sources: 'saf', temperature: 'mdl', top_p: 'mdl', workbench: 'sbx', write_files: 'fil',
    'team.helpers.*.expects': 'flw', 'team.helpers.*.package': 'flw', 'team.helpers.*.release': 'flw',
  },
  workflows: { 'case.again': 'flw', 'case.class': 'saf', kept: 'mem', open_to: 'flw', safe_again: 'flw', 'triggers.*.about': 'flw', 'triggers.*.from': 'flw', 'triggers.*.limit.per_sender': 'flw', 'triggers.*.thanks': 'flw', 'triggers.*.same_letter': 'flw', 'triggers.*.limit.in_a_row': 'flw', 'triggers.*.try_again': 'flw', 'steps.*.clock': 'flw', 'steps.*.connections': 'cnx', 'steps.*.expects': 'flw', 'steps.*.mail': 'flw', 'steps.*.never_by': 'flw', 'steps.*.outside': 'flw', 'steps.*.package': 'flw', 'steps.*.release': 'flw', 'steps.*.sources': 'saf' },
  objects: { rates: 'map', company_map: 'map', questions: 'dat', 'fields.*.agents_may': 'dat', 'fields.*.also': 'dat', 'fields.*.examples': 'dat', 'fields.*.value_words': 'dat', 'fields.*.written': 'dat', 'fields.*.tax': 'dat', 'fields.*.kept_in': 'dat', 'fields.*.rate': 'dat', 'fields.*.unit': 'dat', 'fields.*.unit_field': 'dat' },
  reads: { needs_all: 'dat', 'call[question].across': 'map', 'call[question].things': 'map', 'call[search].things': 'map', 'call[search].across': 'map', 'call[search].about': 'map', 'call[method].answer': ['cnx', 'fil'], 'call[method].as': 'fil', 'call[method].soap': 'cnx', 'call[method].xml': 'cnx', 'call[search].by': 'kbs', 'call[search].where': 'kbs', 'call[search].age': 'kbs', 'call[search].holds_on': 'kbs', 'call[search].finds': 'cnx', 'call[search].since': 'cnx', 'call[search].until': 'cnx', 'call[search].country': 'cnx', 'call[search].language': 'cnx', 'call[table].whole_table': 'dat' },
  actions: { 'approval.as_before': 'flw', 'approval.clock': 'flw', 'approval.in_parts': 'flw', 'approval.mail': 'flw', 'approval.never_by': 'flw', 'approval.outside': 'flw', 'approval.own.only': 'cht', 'call[method].answer': ['cnx', 'fil'], 'call[method].as': 'fil', 'call[method].soap': 'cnx', 'call[method].xml': 'cnx', 'check.changed_since': 'flw', 'check.same': 'flw', 'check.may_differ': 'flw', unanswered_letter: 'flw' },
  documents: { class: 'saf', fields: 'kbs' },
  rules: { version: 'flw', 'table.order': 'flw', 'table.variants': 'flw' },
  skills: { 'allowed-tools': 'lib', compatibility: 'lib', license: 'lib', metadata: 'lib' },
  tests: { events: 'qua', kept: 'mem', others: 'flw', 'person.email': 'cht', 'person.name': 'cht', protect: 'flw', recorded: 'qua', talk: 'cht', variants: 'flw', 'expect.alike': 'saf', 'expect.judges': 'qua', 'expect.kept': 'mem' },
}
/** What a value can say of itself wherever one is described: in an input, a result, a field of an object. */
const OF_VALUES: Readonly<Record<string, NewPartsGroup>> = { types: 'fil', max_bytes: 'fil', reading: 'fil', database: 'saf', from_person: 'cht' }
/** A file that a step asks a person for had its kinds and its size before. */
const isAskedFile = (path: StepPath): boolean => path.at(-3) === 'form' && path[0] !== 'form' && path.at(-1) !== 'reading'

/** `steps.2.then.steps.0.package` is `steps.*.package`, and the names between two words of the format are `*`. */
function matches(place: string, path: StepPath, way: string | undefined): boolean {
  const wanted = place.split('.')
  const lastStep = wanted[0] === 'steps' ? path.findLastIndex((name, index) => name === 'steps' && typeof path[index + 1] === 'number') : 0
  const own = path.slice(Math.max(lastStep, 0))
  return own.length === wanted.length && wanted.every((one, index) => {
    const [name, form] = one.split(/[[\]]/)
    return (one === '*' || name === own[index]) && (form === undefined || (index === wanted.length - 2 && form === way))
  })
}

const listOf = (groups: Groups): readonly NewPartsGroup[] => (typeof groups === 'string' ? [groups] : groups)
/** A kind of file that is new itself has its own switch, and is offered with all that it has, but for what came later still and stands in `FIELDS`. */
const isNewPart = (part: PartName): boolean => Object.hasOwn(GROUP_OF_PART, part)

/** The groups with which this field came, or nothing for one of before. `way`: which form the group around it has. */
export function groupsOfField(part: PartName, path: StepPath, way?: string): readonly NewPartsGroup[] | undefined {
  const name = String(path.at(-1))
  if (!isNewPart(part) && path.length > 1 && Object.hasOwn(OF_VALUES, name) && !isAskedFile(path)) return [OF_VALUES[name]!]
  const found = Object.entries(FIELDS[part] ?? {}).find(([place]) => matches(place, path, way))
  return found && listOf(found[1])
}

/** The functions of an expression that came with the steps that give data another shape (FLW-3). */
export const FUNCTIONS_FOR_DATA = [
  'merge', 'group', 'group_sum', 'chunk', 'flatten', 'keys', 'values', 'date_add', 'working_days_between', 'month_start', 'month_end', 'format_date', 'parse_date', 'hash', 'base64_encode', 'base64_decode', 'url_encode', 'url_decode',
  'parse_json', 'parse_csv', 'to_csv', 'to_short_table', 'parse_short_table', 'format_number', 'parse_number', 'write_as', 'share_out', 'in_parts',
] as const
/** The same for a function of an expression. */
export const groupsOfFunction = (name: string): readonly NewPartsGroup[] | undefined => ((FUNCTIONS_FOR_DATA as readonly string[]).includes(name) ? ['flw'] : name === 'minutes_between' ? ['map'] : name === 'is_right_number' ? ['saf'] : undefined)
const ONE_NEW = new RegExp(`\\b(${[...FUNCTIONS_FOR_DATA, 'minutes_between', 'is_right_number'].join('|')})\\s*\\(`)

/** The kinds of a connection, and the fields that only one of them has. */
const KINDS: Readonly<Record<string, { group: NewPartsGroup; fields: readonly string[] }>> = {
  app: { group: 'cnx', fields: ['app'] },
  knowledge: { group: 'kbs', fields: ['base', 'bases', 'label', 'test_documents'] },
  web: { group: 'cnx', fields: ['sites'] },
  sftp: { group: 'fil', fields: [] },
  // repositories in which an agent works (TOL-5)
  git: { group: 'cnx', fields: [] },
  // the tables of a project that came as files (DAT-6)
  tables: { group: 'dat', fields: [] },
  a2a: { group: 'opn', fields: [] },
}
/** The field without which a connection of this kind says nothing, such as which knowledge base it is. A form shows it at once. */
export const fieldOfKind = (kind: unknown): readonly string[] => KINDS[String(kind)]?.fields.slice(0, 1) ?? []
/** Whether a field of a connection belongs only to another kind than its own. */
export const isOfOtherKind = (field: unknown, kind: unknown): boolean => Object.entries(KINDS).some(([one, { fields }]) => one !== kind && fields.includes(String(field)))

/** The group of a field that only a new kind of connection has. */
export const groupsOfKindsField = (field: unknown): readonly NewPartsGroup[] | undefined => {
  const kind = Object.values(KINDS).find(({ fields }) => fields.includes(String(field)))
  return kind && [kind.group]
}

/** All ways of a decision table except the two that were there before (FLW-4). */
const FITS_OF_BEFORE: ReadonlySet<string> = new Set(['one', 'first'])

/** The same for one of the words that a field can have. */
export function groupsOfWord(part: PartName, path: StepPath, word: unknown): readonly NewPartsGroup[] | undefined {
  if (isNewPart(part)) return undefined
  const name = path.at(-1)
  if (part === 'connections' && name === 'kind') return Object.hasOwn(KINDS, String(word)) ? [KINDS[String(word)]!.group] : undefined
  if (part === 'rules' && path.join('.') === 'table.fits') return FITS_OF_BEFORE.has(String(word)) ? undefined : ['flw']
  return name === 'format' && (word === 'sql' || word === 'openapi' || isCheckedNumber(String(word))) ? ['saf'] : undefined
}

/** The same for a kind of step. */
export const groupsOfStep = (kind: StepKind): readonly NewPartsGroup[] | undefined => (Object.hasOwn(GROUP_OF_STEP, kind) ? [GROUP_OF_STEP[kind]!] : undefined)

/** By the first of the forms that a place can have, and where that is not enough by the name of the field. */
const WAYS_GROUP: Readonly<Record<string, string>> = { judges: 'score', step: 'note', manual: 'start', stop: 'failure', kind: 'source', method: 'call', row_rules: 'person', none: 'key', sum_of: 'limit', never: 'approval', contains: 'check', yes_no: 'scale', json: 'answer', map: 'columns', origin: 'groups', all: 'cases', heading: 'block', then: 'otherwise' }
/** The word that stands for all forms of a place, by which a page has words for them. */
export const waysGroup = (ids: readonly string[], path: StepPath): string => (path.at(-1) === 'agents_may' || path.at(-1) === 'agents_may_read' ? String(path.at(-1)) : path.at(-1) === 'as_before' || path.at(-1) === 'in_parts' ? String(path.at(-1)) : path.at(-1) === 'says' ? 'said' : WAYS_GROUP[ids[0] ?? '']) ?? (ids.includes('one') && ids.includes('table') ? 'place' : ids.includes('one') && ids.includes('test') ? 'case' : ids.includes('says') ? 'talk' : ids.includes('expr') ? 'cell' : ids.includes('one') && ids.includes('list') ? 'values' : ids.includes('each') ? 'result' : path.at(-1) === 'undo' ? 'undo' : 'until')

/** By the word that stands for all forms of a place (`waysGroup`) and the form. */
const WAYS: Readonly<Record<string, NewPartsGroup>> = {
  'call.action': 'cnx', 'call.browse': 'cnx', 'call.page': 'cnx', 'call.prompt': 'cnx', 'call.resource': 'cnx', 'call.question': 'dat', 'call.ask_facts': 'kbs', 'call.ask_web': 'cnx', 'call.skill': 'opn',
  'call.files_in': 'fil', 'call.fetch': 'fil', 'call.put': 'fil', 'call.make_folder': 'fil', 'call.remove_file': 'fil',
  // what an agent does in a repository (TOL-5)
  'call.git': 'cnx',
  'answer.file': 'fil', 'answer.xml': 'cnx', 'answer.text': 'cnx', 'answer.csv': 'cnx', 'key.connection': 'cnx', 'start.app': 'cnx', 'result.rows_of': 'fil',
}
/** The same for one of several forms, such as "An action of a ready connection". */
export const groupsOfWay = (part: PartName, waysGroup: string, way: string): readonly NewPartsGroup[] | undefined => (!isNewPart(part) && Object.hasOwn(WAYS, `${waysGroup}.${way}`) ? [WAYS[`${waysGroup}.${way}`]!] : undefined)

/** Who asks, as a value of a run (FIN-7). */
export const groupsOfReference = (name: string): readonly NewPartsGroup[] | undefined => (name.startsWith('run.person.') ? ['cht'] : undefined)

/** Whether a form offers what came with these groups. */
export const isOn = (groups: readonly NewPartsGroup[] | undefined, on: GroupsOn): boolean => groups === undefined || groups.some((group) => on.has(group))

/** Something in a package that came with a new part. */
export interface NewPart {
  file: string
  path: StepPath
  /** What a person or a model finds there: the name of the field, `kind: rank` for a step, `kind: a2a` for a word, the kind of the file. */
  name: string
  groups: readonly NewPartsGroup[]
}
const WHO_ASKS = /\$\{[^{}]*\brun\.person\./

/** The fields right in a file. */
const fieldsIn = (files: PackageFiles, file: string): readonly FormField[] => {
  const input = formAt(files, file, [])?.input
  return input?.kind === 'group' ? input.fields : []
}

/** Everything in these files that came with a new part. What stands inside of such a thing is not named again. */
export function newPartsIn(files: PackageFiles): NewPart[] {
  const found: NewPart[] = []
  for (const file of files.keys()) {
    const part = partOfPath(file)?.part
    if (part === undefined) continue
    const say = (path: StepPath, name: string, groups: readonly NewPartsGroup[] | undefined): boolean => {
      if (groups) found.push({ file, path, name, groups })
      return groups !== undefined
    }
    if (Object.hasOwn(GROUP_OF_PART, part)) {
      say([], part, [GROUP_OF_PART[part as keyof typeof GROUP_OF_PART]])
      for (const { path, name, value } of FIELDS[part] ? fieldsIn(files, file) : []) if (value !== undefined) say(path, String(name), groupsOfField(part, path))
      continue
    }
    const walk = ({ path, name, value, ways, way, input }: FormField, wayAround?: string): void => {
      if (value === undefined || say(path, String(name), path.length === 0 ? undefined : groupsOfField(part, path, wayAround))) return
      if (way !== undefined && say(path, way, groupsOfWay(part, waysGroup(ways.map(({ id }) => id), path), way))) return
      if (say(path, `${String(name)}: ${String(value)}`, input.kind === 'choice' ? groupsOfWord(part, path, value) : undefined)) return
      if (typeof value === 'string') {
        if (WHO_ASKS.test(value)) say(path, 'run.person', groupsOfReference('run.person.'))
        const name = ONE_NEW.exec(value)?.[1]
        if (name !== undefined && parseExpression(value).ok) say(path, `${name}()`, groupsOfFunction(name))
      }
      if (input.kind === 'group' || input.kind === 'named') for (const one of input.fields) walk(one, way)
      if (input.kind === 'list') for (const one of input.items) walk(one)
      if (input.kind === 'steps' && Array.isArray(value)) {
        value.forEach((step: { kind?: StepKind } | null, index) => {
          if (step?.kind !== undefined && say([...path, index], `kind: ${step.kind}`, groupsOfStep(step.kind))) return
          const form = formAt(files, file, [...path, index])
          if (form) walk(form)
        })
      }
    }
    const root = formAt(files, file, [])
    if (root) walk(root)
  }
  return found
}
