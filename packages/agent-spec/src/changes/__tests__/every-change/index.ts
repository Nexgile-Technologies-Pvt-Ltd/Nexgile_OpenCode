/** Every small change that the format allows in the two larger examples: a field less, another value, another order, another name. */
import { INFORMATION_CLASSES } from '../../../classes/schemes.ts'
import { example } from '../../../files/__tests__/helpers.ts'
import { readPackage } from '../../../files/index.ts'
import { PACKAGE_PARTS, readPart, type AgentPackage, type Link, type MapThing, type MapWord, type PackageJudge, type PackageNumber, type PackageTest, type PartName, type ProtectInTest, type Rule, type Step, type Workflow } from '../../../schema/index.ts'
import type { Version } from '../../index.ts'
import { canFit } from './fits.ts'

type Path = (string | number)[]
export interface OneChange {
  what: string
  before: Version
  after: Version
}

export const versionOf = (model: Partial<AgentPackage>): Version => ({
  model: { agents: {}, workflows: {}, objects: {}, links: {}, things: {}, words: {}, matches: {}, reads: {}, rules: {}, actions: {}, numbers: {}, examples: {}, policies: {}, python: {}, javascript: {}, skills: {}, templates: {}, skillFiles: {}, tables: {}, documents: {}, facts: {}, tests: {}, judges: {}, personas: {}, wishes: {}, notes: {}, ...model },
  files: new Map(),
  broken: new Set(),
})
/** The examples: a package as a person writes it, one with nearly every field, a team, an agent that people talk with, judges, a test that compares groups, people outside who answer, a step that reshapes data, steps with code, tables that agents may ask, one whose models have to be in a region, a system of the catalogue, an agent of another platform, systems that speak XML, and places that keep files. */
export const models = ['v1/refund', 'v1/everything', 'v1/countries', 'v1/service-answers', 'v1/credit', 'v1/deliveries', 'v1/helpdesk', 'v1/judges', 'v1/judged-desk', 'v1/severe-desk', 'v1/bills', 'v1/lending', 'v1/talks', 'v1/incoming-letters', 'v1/parts-offer', 'v1/supplier-portal', 'v1/data-delivery', 'v1/small-repair', 'v1/many-repositories', 'v1/letters', 'v1/offer', 'v1/price-check', 'v1/orders', 'v1/bulk-order', 'v1/credit-check', 'v1/new-offer', 'v1/region', 'v1/sales', 'v1/knowledge', 'v1/servers', 'v1/tasks', 'v1/freight', 'v1/parcels', 'v1/contract-changes', 'v1/delays', 'v1/open-invoices', 'v1/one-customer'].map((name) => ({ name, model: readPackage(example(name)).package.model as AgentPackage }))
/** A skill with every field that one can have. What else its package has, the others have too. */
const { model: { skills, skillFiles } } = readPackage(example('v1/claims')).package
models.push({ name: 'v1/claims', model: versionOf({ skills, skillFiles }).model as AgentPackage })
// only its agent: what stands around it is in the others
models.push({ name: 'v1/lamp-help', model: versionOf({ agents: readPackage(example('v1/lamp-help')).package.model.agents }).model as AgentPackage })
models.push({ name: 'v1/client-by-name', model: versionOf({ matches: readPackage(example('v1/client-by-name')).package.model.matches }).model as AgentPackage })

/** Other values that fit where the first one stands. */
const LIKE: [RegExp, string[]][] = [
  [/^\d+[smhd]$/, ['7s', '49h']],
  // where only whole days fit
  [/^90d$/, ['9d']],
  [/^\d+ days$/, ['12 months']],
  [/^\d+(\.\d+)?$/, ['0.02', '9000.00']],
  // from where on a pair is sure, and which field says when a record was changed
  [/^0\.[5-9]\d*$/, ['0.7', '0.97']],
  [/^(changed|updated)_on$/, ['other_day']],
  [/^\d{4}-\d\d-\d\d$/, ['2026-02-03', '2031-02-03']],
  [/^\d{4}-\d\d-\d\dT/, ['2027-01-01T10:00:00Z']],
  [/^[A-Z]{3}$/, ['JPY']],
  // until when, as a time of the day or as a duration
  [/^\d\d:\d\d$/, ['04:00', '6h']],
  [/^sha256:/, [`sha256:${'9'.repeat(64)}`]],
  [/^role:/, ['role:somebody-else']],
  [/\.docx$/, ['another-one.docx']],
  [/^docs:/, ['docs://handbook/all']],
  [/^(action|read|rule|object):/, ['read:another-one', 'action:another-one', 'object:another-one']],
  [/^\d+ .* .* .* /, ['5 7 * * 1']],
  [/^\s*</, ['<Other/>']],
  // over the rows of a table, whose columns stand without `${…}`
  [/^(?!.*\$\{(?!person\.)).*[<>=]/, ['another_one > 1', 'true']],
  [/\$\{(?!person\.).*[<>=]|[<>=].*\$\{(?!person\.)|^\$\{/, ['decimal(${input.amount}) > 1', 'true', '${input.other}', 'always']],
]
/** Words of which one can stand where another one does. */
const GROUPS: readonly (readonly string[])[] = [
  ['json', 'table', 'itself'],
  ['low', 'medium', 'high', 'critical'], ['note', 'warn', 'ask', 'refuse'],
  ['email', 'name', 'id'],
  ['hundredths', 'thousands', 'minor_units'], ['hour', 'day', 'week', 'month', 'case'], ['agent', 'workflow', 'person', 'area'], ['read', 'act'], ['draft', 'tested', 'approved', 'outdated'], ['reversible', 'compensated', 'final'], ['stop', 'continue'],
  ['person', 'itself'], ['everything', 'itself'], ['person', 'vault'], ['once', 'never'], ['one', 'first'], ['signature', 'access_key'], ['before_effect', 'any_error'], ['up', 'down'], ['from', 'to', 'both', 'none'], ['done', 'failed', 'waiting'], ['yes', 'no', 'none'],
  ['create', 'update'], ['from_start', 'from_failed_step'], ['system_away', 'time_up', 'any'], ['equals', 'more', 'one_of'], ['in_query', 'row_rules'], ['decimal', 'date', 'email'], ['GET', 'POST', 'PUT', 'DELETE'], ['slow', 'late', 'twice'], ['document', 'code', 'person'], ['key', 'match', 'model'],
  ['http', 'mcp', 'sql', 'sharepoint', 'servicenow', 'worker', 'documents'], ['none', 'connection'],
  ['every_test', 'named'], ['yes_no', 'percent'], ['input', 'instructions', 'sources'], ['all', 'any', 'none'], ['characters', 'words'], ['de', 'fr'], ['1.1', '1.2'], ['python', 'javascript'], ['general', 'python', 'node', 'java'], ['follows-instructions', 'complete'], ['docx', 'pdf'], ['md', 'txt'], ['xlsx', 'csv'], INFORMATION_CLASSES,
]
function others(value: unknown): unknown[] {
  if (typeof value === 'number') return [value + 1, Math.max(value - 1, 0)]
  if (typeof value === 'boolean') return [!value]
  if (value === null) return ['another-one', '2031-02-03']
  if (typeof value !== 'string') return []
  const fits = LIKE.filter(([like]) => like.test(value)).flatMap(([, values]) => values)
  if (fits.length > 0) return fits
  const words = GROUPS.filter((group) => group.includes(value)).flat()
  if (words.length > 0) return words
  if (value.startsWith('/')) return ['/another/one']
  return /^[\w.-]{1,40}$/.test(value) ? ['another-one', '1.2.3', 'Europe/Paris'] : ['a longer text', 'Europe/Paris', 'text/plain']
}
/** Fields that the examples do not have, or not everywhere. */
const MORE: Record<string, unknown[]> = {
  team: [{ helpers: [{ agent: 'x' }], tools: ['action:y'], at_once: 2 }, { helpers: [{ agent: 'x' }], tools: ['read:y'] }], hands_over: [['x'], ['x', 'z']], budget: [{ money: { amount: '1.00', currency: 'EUR' }, tokens: 9 }],
  mail: [{ texts: { en: { subject: 'Please look', text: 'It waits.' } } }], outside: [{ people: [{ email: 'audit@auditor.test' }] }], allow: [['person'], ['amount', 'text']], page: ['More to read.'],
  facts: [[{ label: 'Price', value: '12.40' }], [{ label: 'Price', value: '${input.price}' }]], button: ['Yes, it is right', 'Agree'], no: ['No, it is wrong', 'Refuse'], design: ['acme'], enough: ['all', 'each_group', 1], yes: [{ field: 'answer', is: 'yes' }], remind: ['7h'], end: ['9h'],
  talk: [[{ says: 'And a broken one?', files: [{ name: 'note.txt', text: 'It is broken.' }], answer: { has: ['30 days'], has_not: ['never'], sources: ['read:r'], judge: ['Is it kind?'] } }], [{ says: '', files: [{ name: 'photo.jpg' }] }], ['And a broken one?'], 'words'],
  chat: [{ open_to: ['role:employee'], time_zone: 'UTC', keep: '30d', max_turns: 9, budget: { money: { amount: '1.00', currency: 'EUR' } } }],
  history: [{ last: 3, older: 'left_out' }, { model: 'second' }, {}], last: [7], older: ['summary', 'left_out'],
  description: ['More words.'], when: ['true'], title: ['Another title'], limit: [{ at_once: 3, per_hour: 9 }, { max: 'none', reason: 'Because.' }, [{ count_of: 'actions', max: 3, per: 'day', for: 'agent' }, { count_of: 'actions', max: 9, per: 'month', for: 'area' }]],
  approval: [{ when: 'never', reason: 'Because.' }, { when: 'always', by: 'role:a', deadline: '1h', stand_in: 'role:b', people: 2, own: { reason: 'Few people.' }, together: { max_amount: { amount: '5.00', currency: 'EUR' }, reason: 'Many.' }, give_up: '9h' }],
  give_up: ['400h'], stand_in: ['role:b'], retry: [{ attempts: 2, wait: '1s' }], timeout: ['3m'], after: [[]], on_failure: ['continue', { steps: [{ id: 'new-end', title: 'New', kind: 'end', result: 'x' }], then: 'continue' }], otherwise: [{ steps: [] }],
  nullable: [true], enum: [['a', 'b']], minLength: [2], maxLength: [9], minItems: [1], maxItems: [9], sent_as: ['number'], personal: [true], ignore_changes: [true], column: ['COL'], written: ['yyyymmdd', 'yyyy-mm-dd'], tax: ['included', 'excluded'], format: ['decimal', 'date'], database: ['postgres', 'oracle'], currency_field: ['currency'], unit_field: ['currency'], currency: ['EUR'], minimum: ['1.00', 1], maximum: ['9.00', 9],
  public: [{ tools: [], texts: { en: { name: 'Help', greeting: 'Hello.', data: 'We keep it.' } } }], hand_over: [{ workflow: 'x', contact: 'c', message: 'm' }], look: [{ color: '#000000' }, { sign: 'A' }], color: ['#ffffff'], privacy: ['https://shop.example/data'], questions: [['How are you?']], closed: ['Come back tomorrow.'], other_way: ['Write to us.'],
  by: ['role:z'], sheets: [['chart'], ['chart', 'page']], late: ['1h'], with: [{ id: 'x' }], depends_on: [['status']], unanswered_letter: ['ask', 'send'], note: ['A note.'], fits: ['first'], tokens: [5], max_tool_calls: [3], knows: [['object:x', 'rule:y']], skills: [['s']], proof: ['access_key'], open_to: [['role:employee']], case_key: ['${input.other}'], time_zone: ['UTC'], when_missed: ['never'], input: [{ id: 'x' }, { type: 'object', properties: { extra: { type: 'array', items: { type: 'string' } } } }],
  about: ['other_id'], keep: ['5d'], output: [{ refund: '${input.x}' }, { type: 'object', properties: { extra: { type: 'string' } } }, ['true']], person: ['row_rules', { column: 'OWNER' }], where: [[{ column: 'A', is: 'equals', value: 1 }]], order: [[{ column: 'A', direction: 'up' }]], behind: ['5m'], headers: [{ 'X-A': 'b' }], query: [{ a: 'b' }], body: [{ a: 1 }], is_error: ['true'], record: ['${input.id}'],
  class: ['protected'], not_after: ['04:00'], pause: ['5m'], safe_again: ['from_start'], try_again: [{ times: 4 }],
  help: ['Help.'], required: [true, ['id']], min: ['1', '2027-01-01'], max: ['2', '2028-01-01'], max_length: [7], max_bytes: [7], types: [['text/plain']], at_once: [3], key: ['${input.k}'], deadline: ['3h'], state: ['failed'], message: ['Done.'], must: [false], at: ['2027-01-01T10:00:00Z'], start: [{ shop: {} }], answers: [[{ step: 'ask', answer: 'yes' }]],
  faults: [[{ connection: 'shop', fault: 'late' }]], recorded: [[{ read: 'r', gave: { a: 1 } }]], result: ['other'], systems: [[{ read: 'r', expect: 'true' }]], actions: [[{ action: 'a', times: 1 }]], judge: [['Is it polite?']], other_changes: [[{ connection: 'shop', place: 'x', reason: 'Because.' }]], tested_with: ['model-1'], reserve: ['main'], table: ['shop.x', { rows: [{ id: 'r', when: {}, then: {} }] }], decided_by: ['role:z'], expressions: [{}],
  approved: [{ by: 'person:mia@acme.test', at: '2027-01-01T10:00:00Z', digest: `sha256:${'1'.repeat(64)}`, tested: true }], object: ['another-one'], errors: ['any_error'], share: [5], own: [{ reason: 'Few.' }],
  sees: [['sources']], real_work: [['talk'], ['run', 'call']], scale: ['percent', { points: ['It names the sum.'] }, { levels: ['Bad.', 'Good.'] }], good_from: [2], judges: [2, { new: { id: 'new', title: 'New', check: { kind: 'language', language: 'fr' } } }, [{ judge: 'j', known: 'The answer.' }, { check: { kind: 'length', of: 'words', max: 9 } }]], own_model: ['allowed'],
  given_tables: [true], examples: [[{ answer: 'You get 5 euros.', result: 1 }]], of: ['${output.other}'], for: ['every_test'], check: [{ kind: 'contains', words: ['a'], how: 'any' }], question: ['Is it kind?'], ready: ['tone'], version: [7], model: ['second'], together: [{ max_amount: { amount: '5.00', currency: 'EUR' }, reason: 'Many.' }], people: [2],
}
const KINDS = ['manual', 'api', 'text', 'date', 'file', 'agent', 'end', 'http', 'mcp']

type Holder = Record<string | number, unknown>
function* changesOf(value: unknown, tried: Set<string>): Generator<{ what: string; path: Path; next: unknown }> {
  const places: Path[] = []
  const walk = (inner: unknown, path: Path) => {
    places.push(path)
    if (typeof inner === 'object' && inner !== null) for (const [name, item] of Object.entries(inner)) walk(item, [...path, Array.isArray(inner) ? Number(name) : name])
  }
  walk(value, [])
  for (const path of places) {
    const edit = (what: string, change: (parent: Holder, name: string | number, whole: Holder) => void) => {
      // only what holds the change is another object
      const box: Holder = { value }
      const own = (holder: Holder, name: string | number): Holder => {
        const inner = holder[name]
        if (typeof inner === 'object' && inner !== null) holder[name] = Array.isArray(inner) ? [...inner] : { ...inner }
        return holder[name] as Holder
      }
      const parent = ['value', ...path].slice(0, -1).reduce<Holder>(own, box)
      own(parent, path.at(-1) ?? 'value')
      change(parent, path.at(-1) ?? 'value', box)
      return { what: `${path.join('.')} ${what}`, path, next: box.value }
    }
    const here = path.reduce<unknown>((inner, name) => (inner as Holder)[name], value)
    // the id of a file is its name
    if (path.length === 1 && (path[0] === 'id' || path[0] === 'name')) continue
    if (path.length > 0) yield edit('gone', (parent, name) => void (Array.isArray(parent) ? parent.splice(name as number, 1) : delete parent[name]))
    for (const other of others(here)) yield edit(`= ${other}`, (parent, name) => void (parent[name] = other))
    if (path.at(-1) === 'kind') for (const kind of KINDS) yield edit(`= ${kind}`, (parent, name) => void (parent[name] = kind))
    if (Array.isArray(here) && here.length > 1) yield edit('turned', (parent, name) => void (parent[name] as unknown[]).reverse())
    if (typeof here !== 'object' || here === null) continue
    if (Array.isArray(here)) {
      if (typeof here[0] === 'object' && here[0] !== null && 'id' in here[0]) yield edit('one more', (parent, name) => void (parent[name] as unknown[]).push({ ...structuredClone(here[0] as object), id: 'one-more' }))
      else yield edit('one more', (parent, name) => void (parent[name] as unknown[]).push('one_more'))
      continue
    }
    yield edit('one more', (parent, name) => void ((parent[name] as Holder).one_more = structuredClone(Object.values(here)[0])))
    // once for each kind of place: what a step of one kind can have, the next one can have too
    const place = `${path.map((name) => (typeof name === 'number' ? '*' : name)).join('.').replace(/(steps\.\*\.)+.*(?=steps\.\*)/, '')} ${(here as Holder).kind ?? ''} ${(here as Holder).type ?? ''} ${'question' in here ? 'question' : ''}`
    if (tried.has(place)) continue
    tried.add(place)
    for (const [name, values] of Object.entries(MORE)) for (const more of values) yield edit(`with ${name}`, (parent, last) => void ((parent[last] as Holder)[name] = structuredClone(more)))
  }
}

/** Whether the format allows it. */
const isAllowed = (part: PartName, path: Path, next: unknown): boolean => canFit(PACKAGE_PARTS[part].schema, path, next) && readPart(PACKAGE_PARTS[part].schema, next).ok

/** One text each, without fields: `largerChanges` has them. */
const TEXTS: ReadonlySet<PartName> = new Set(['policies', 'python', 'javascript', 'skillFiles', 'templates', 'tables'])

/** All of them, each as a package that holds only the changed file. `parts`: only those. */
export function* everyChange(parts: readonly PartName[] = Object.keys(PACKAGE_PARTS) as PartName[]): Generator<OneChange> {
  for (const { name, model } of models) {
    for (const part of parts) {
      if (TEXTS.has(part) || model[part] === undefined) continue
      const single = PACKAGE_PARTS[part].after === undefined
      const files: [string, unknown][] = single ? [['', model[part]]] : Object.entries(model[part] as object)
      const packed = (id: string, value: unknown) => versionOf({ [part]: single ? value : { [id]: value } })
      const tried = new Set<string>()
      for (const [id, value] of files) {
        const before = packed(id, value)
        const seen = new Set([JSON.stringify(value)])
        for (const { what, path, next } of changesOf(value, tried)) {
          const text = JSON.stringify(next)
          if (seen.has(text) || !isAllowed(part, path, next)) continue
          seen.add(text)
          yield { what: `${name} ${part}/${id}: ${what}`, before, after: packed(id, next) }
        }
        yield { what: `${name} ${part}/${id}: not there`, before, after: versionOf({}) }
        if (!single) yield { what: `${name} ${part}/${id}: another name`, before, after: packed('another-name', { ...(value as object), [part === 'skills' ? 'name' : 'id']: 'another-name' }) }
      }
    }
  }
}

const word = (language: string) => ({ id: 'w', title: 'W', description: 'It means this.', language }) as unknown as MapWord
/** What the examples cannot become by one small change. */
export function* largerChanges(): Generator<OneChange> {
  const whole = models[1]!.model
  const step = (one: object): Version => versionOf({ workflows: { w: { id: 'w', title: 'W', steps: [{ id: 's', title: 'S', ...one }], triggers: [] } as unknown as Workflow } })
  const pair = (what: string, before: Version, after: Version) => ({ what, before, after })
  const branches = (...list: [string, string][]) => step({ kind: 'choose', branches: list.map(([id, title]) => ({ id, title, when: 'true', steps: [{ id: `end-${title}`, title, kind: 'end', result: 'x' }] })) })
  yield pair('a new branch', branches(['a', 'one']), branches(['a', 'one'], ['b', 'two']))
  yield pair('branches in another order', branches(['a', 'one'], ['b', 'two']), branches(['b', 'two'], ['a', 'one']))
  const speaks = (others: string) => versionOf({ agents: { a: { ...whole.agents.helper, languages: { only: ['en', 'de'], others } } } as unknown as AgentPackage['agents'] })
  yield pair('another language for everybody else', speaks('en'), speaks('de'))
  const wait = (one: object) => step({ kind: 'wait', ...one })
  yield pair('it waits for an event', wait({ for: '2d' }), wait({ event: 'paid', key: '${input.a}', deadline: '9d' }))
  yield pair('it waits for a day', wait({ for: '2d' }), wait({ until: '${input.a}' }))
  yield pair('another kind of step', wait({ for: '2d' }), step({ kind: 'end', result: 'x' }))
  yield pair('another kind of field', step({ kind: 'ask', deadline: '1d', form: [{ id: 'a', label: 'A', kind: 'text' }] }), step({ kind: 'ask', deadline: '1d', form: [{ id: 'a', label: 'A', kind: 'date' }] }))
  const remember = (one: object) => step({ kind: 'remember', name: 'k', ...one })
  yield pair('it counts instead', remember({ set: '${input.a}' }), remember({ add: '1' }))
  yield pair('it asks whether it was there', remember({ look: true }), remember({ put: '${input.a}' }))
  yield pair('it forgets', remember({ look: true }), remember({ forget: true }))
  const keep = (one: object) => step({ kind: 'keep-in-knowledge', connection: 'k', key: 'a', ...one })
  yield pair('it keeps the file instead of a text', keep({ text: 'So it goes.' }), keep({ file: '${input.a}' }))
  yield pair('it takes the document out', keep({ text: 'So it goes.' }), keep({ take_out: true }))
  const protect = (one: object) => step({ kind: 'protect', do: 'decrypt', way: 'aes-256-gcm', key: 'k', value: '${input.a}', ...one })
  yield pair('it is signed and not encrypted', protect({ do: 'encrypt' }), protect({ do: 'sign', way: 'ed25519' }))
  yield pair('agents may read some of it', protect({}), protect({ agents_may_read: ['a'] }))
  yield pair('agents may read all of it', protect({ agents_may_read: ['a'] }), protect({ agents_may_read: true }))
  yield pair('agents may read other fields of it', protect({ agents_may_read: ['a', 'b'] }), protect({ agents_may_read: ['a', 'c'] }))
  yield pair('nobody has to have signed it any more', protect({ way: 'openpgp', signed_by: 'a' }), protect({ way: 'openpgp' }))
  yield pair('another key signed it', protect({ way: 'openpgp', signed_by: 'a' }), protect({ way: 'openpgp', signed_by: 'b' }))
  yield pair('another key opens it', protect({}), protect({ key: 'l' }))
  yield pair('another value is opened', protect({}), protect({ value: '${input.b}' }))
  yield pair('it is locked for one more', protect({ do: 'encrypt', way: 'openpgp' }), protect({ do: 'encrypt', way: 'openpgp', more_keys: ['l'] }))
  yield pair('it is signed too', protect({ do: 'encrypt', way: 'openpgp' }), protect({ do: 'encrypt', way: 'openpgp', sign_with: 'a' }))
  yield pair('another key signs it too', protect({ do: 'encrypt', way: 'openpgp', sign_with: 'a' }), protect({ do: 'encrypt', way: 'openpgp', sign_with: 'b' }))
  yield pair('only some of it is locked', protect({ do: 'encrypt' }), protect({ do: 'encrypt', fields: ['a'] }))
  yield pair('other fields of it are locked', protect({ do: 'encrypt', fields: ['a', 'b'] }), protect({ do: 'encrypt', fields: ['a', 'c'] }))
  yield pair('it is locked for one thing', protect({ do: 'encrypt' }), protect({ do: 'encrypt', bound_to: '${input.b}' }))
  yield pair('it is locked for another thing', protect({ do: 'encrypt', bound_to: '${input.b}' }), protect({ do: 'encrypt', bound_to: '${input.c}' }))
  yield pair('the new file has a name', protect({ do: 'encrypt', way: 'openpgp' }), protect({ do: 'encrypt', way: 'openpgp', file_name: 'a.pgp' }))
  yield pair('the new file has another name', protect({ do: 'encrypt', way: 'openpgp', file_name: 'a.pgp' }), protect({ do: 'encrypt', way: 'openpgp', file_name: 'b.pgp' }))
  const checks = (one: object) => protect({ do: 'check', way: 'hmac-sha256', ...one })
  yield pair('the signature is a letter with its text', checks({ signature: '${input.b}' }), checks({}))
  yield pair('the signature stands elsewhere', checks({ signature: '${input.b}' }), checks({ signature: '${input.c}' }))
  yield pair('a partner writes it in another way', checks({}), checks({ layout: { as: 'hex' } }))
  yield pair('a partner writes the bytes in another way', checks({ layout: { as: 'hex' } }), checks({ layout: { as: 'base64url' } }))
  const order = ['text', 'nonce', 'tag']
  yield pair('a partner writes the bytes as usual', protect({ layout: { as: 'hex', order } }), protect({ layout: { order } }))
  yield pair('a partner writes the parts in another order', protect({ layout: { order } }), protect({ layout: { order: ['nonce', 'tag', 'text'] } }))
  const flow = (more: object) => step({ kind: 'workflow', workflow: 'check', ...more })
  const expects = { input: { type: 'object', properties: {} } }
  yield pair('a flow of another package', flow({}), flow({ package: 'credit-check', release: '^3.2', expects }))
  yield pair('another release of that package', flow({ package: 'credit-check', release: '^3.2', expects }), flow({ package: 'credit-check', release: '^4', expects }))
  const computer = (more: object) => step({ kind: 'computer', agent: 'a', goal: 'Look.', browser: { connection: 'c', sites: ['a.example.com'] }, budget: {}, timeout: '5m', ...more })
  yield pair('it may send something when a person says yes', computer({}), computer({ ask: { to: 'role:a', deadline: '1h' } }))
  yield pair('it has a folder', computer({}), computer({ files: true }))
  yield pair('somebody signs in and not the area', computer({ browser: { connection: 'c', sites: ['a.example.com'], sign_in: 'person' } }), computer({ browser: { connection: 'c', sites: ['a.example.com'], sign_in: 'vault' } }))
  const bench = (more: object) => step({ kind: 'workbench', agent: 'a', goal: 'Repair it.', workbench: { image: 'python', keep: '1d', ...more }, budget: {}, timeout: '5m' })
  const packages = { npm: ['left-pad'] }
  yield pair('its commands reach a site', bench({}), bench({ network: { connection: 'c', sites: ['a.example.com'] } }))
  yield pair('its commands reach nothing any more', bench({ network: { connection: 'c', sites: ['a.example.com'] } }), bench({}))
  yield pair('it may install packages', bench({ network: { connection: 'c', sites: ['a.example.com'] } }), bench({ network: { connection: 'c', sites: ['a.example.com'], packages } }))
  yield pair('it may install none any more', bench({ network: { connection: 'c', sites: ['a.example.com'], packages } }), bench({ network: { connection: 'c', sites: ['a.example.com'] } }))
  const repositories = [{ connection: 'c', repository: 'acme/shop' }]
  yield pair('a repository lies on it', bench({}), bench({ repositories }))
  yield pair('no repository lies on it any more', bench({ repositories }), bench({}))
  yield pair('one more repository, from another branch', bench({ repositories }), bench({ repositories: [...repositories, { connection: 'c', repository: 'acme/prices', from: 'release/2', branch: 'agent/a' }] }))
  yield pair('it waits for the checks', bench({ repositories }), bench({ repositories, checks: { within: '2h', tries: 2 } }))
  yield pair('it repairs more often', bench({ repositories, checks: { within: '2h', tries: 2 } }), bench({ repositories, checks: { within: '4h' } }))
  const kept = (one: object) => versionOf({ workflows: { w: { id: 'w', title: 'W', kept: { k: { keep: '9d', ...one } }, steps: [] as Step[], triggers: [] } as unknown as Workflow } })
  yield pair('it keeps a long list', kept({ schema: { type: 'string' } }), kept({ entries: { type: 'string', maxLength: 9 } }))
  const action = (call: object) => versionOf({ actions: { a: { ...whole.actions['open-order'], call } } as unknown as AgentPackage['actions'] })
  const sends = (as?: string) => action({ method: 'POST', path: '/a', body: '${input.a}', ...(as && { as }) })
  yield pair('the bytes of a file and no JSON', sends(), sends('file'))
  yield pair('a form with a file and not the file alone', sends('file'), sends('multipart'))
  yield pair('JSON and no file', sends('file'), sends())
  yield pair('another way to call', action({ method: 'POST', path: '/a' }), action({ function: 'a', version: '1' }))
  yield pair('it changes a record', action({ table: 't', change: 'create', values: {} }), action({ table: 't', change: 'update', record: '${input.id}', values: {} }))
  yield pair('a ready connection does it', action({ method: 'POST', path: '/a' }), action({ action: 'make-task', version: '1' }))
  yield pair('it opens a pull request', action({ method: 'POST', path: '/a' }), action({ git: 'open_pull_request' }))
  yield pair('it pushes and opens nothing', action({ git: 'open_pull_request' }), action({ git: 'push' }))
  yield pair('it pushes a new branch', action({ git: 'push' }), action({ git: 'push', new_branch: true }))
  const searched = (call: object) => versionOf({ reads: { r: { ...whole.reads['by-search'], call: { search: '${input.question}', ...call } } } as unknown as AgentPackage['reads'] })
  yield pair('only some documents are searched', searched({ limit: 5 }), searched({ limit: 5, where: [{ field: 'country', is: 'equals', case: 'country' }] }))
  yield pair('every document is searched', searched({ limit: 5, where: [{ field: 'country', is: 'equals', case: 'country' }] }), searched({ limit: 5 }))
  yield pair('the settings of the knowledge base say how many', searched({ limit: 5 }), searched({}))
  const connection = (one: object) => versionOf({ connections: { connections: { shop: { access: 'itself', ...one } } } as unknown as AgentPackage['connections'] })
  const paper = (one: object) => versionOf({ documents: { rules: { id: 'rules', title: 'Rules', body: 'Read this.', ...one } } as unknown as AgentPackage['documents'] })
  yield pair('a document gets a higher class', paper({ class: 'official' }), paper({ class: 'protected' }))
  yield pair('a ready connection leads there', connection({ kind: 'http' }), connection({ kind: 'app', app: 'todoist' }))
  yield pair('a knowledge base of the area is there', connection({ kind: 'documents' }), connection({ kind: 'knowledge', base: 'refund-rules', test_documents: ['refund-rules'] }))
  yield pair('several knowledge bases are searched as one', connection({ kind: 'knowledge', base: 'refund-rules' }), connection({ kind: 'knowledge', bases: ['refund-rules', 'shops'] }))
  yield pair('all bases with a label are searched', connection({ kind: 'knowledge', bases: ['refund-rules', 'shops'] }), connection({ kind: 'knowledge', label: 'service' }))
  yield pair('every site of the area is searched', connection({ kind: 'web', sites: ['customs.example.com'] }), connection({ kind: 'web' }))
  yield pair('only named sites are searched', connection({ kind: 'web' }), connection({ kind: 'web', sites: ['customs.example.com'] }))
  yield pair('one more site is searched', connection({ kind: 'web', sites: ['customs.example.com'] }), connection({ kind: 'web', sites: ['customs.example.com', '*.example.com'] }))
  const ofWeb = (call: object) => versionOf({ reads: { r: { ...whole.reads['by-search'], use: undefined, call } } as unknown as AgentPackage['reads'] })
  const webSearch = { search: '${input.question}', limit: 5 }
  yield pair('the web is searched for news', ofWeb(webSearch), ofWeb({ ...webSearch, finds: 'news' }))
  const [older, newer] = [{ since: '2027-01-01', until: '2027-01-31', country: 'DE', language: 'de' }, { since: '2027-02-01', until: '2027-02-28', country: 'FR', language: 'fr' }]
  yield pair('only a time, a country and a language are searched', ofWeb(webSearch), ofWeb({ ...webSearch, ...older }))
  yield pair('another time, country and language are searched', ofWeb({ ...webSearch, ...older }), ofWeb({ ...webSearch, ...newer }))
  yield pair('the web is asked a question', ofWeb(webSearch), ofWeb({ ask_web: '${input.question}' }))
  yield pair('the web is asked something else', ofWeb({ ask_web: '${input.question}' }), ofWeb({ ask_web: 'hours of ${input.question}' }))
  yield pair('a page is read', ofWeb({ search: '${input.question}', limit: 5 }), ofWeb({ page: '${input.question}', limit: 5 }))
  yield pair('more of a page is read', ofWeb({ page: '${input.question}', limit: 5 }), ofWeb({ page: '${input.question}', about: '${input.question}', limit: 9 }))
  yield pair('something else of another page is read', ofWeb({ page: '${input.question}', about: '${input.question}', limit: 5 }), ofWeb({ page: 'https://customs.example.com/${input.question}', about: 'hours ${input.question}', limit: 5 }))
  yield pair('a browser begins elsewhere', ofWeb({ browse: '${input.question}' }), ofWeb({ browse: 'https://customs.example.com/${input.question}' }))
  yield pair('a browser does something', ofWeb({ browse: '${input.question}' }), ofWeb({ browse: '${input.question}', steps: '${input.question}' }))
  yield pair('a browser does something else', ofWeb({ browse: '${input.question}', steps: '${input.steps}' }), ofWeb({ browse: '${input.question}', steps: '${input.others}' }))
  const ofBase = (call: object) => versionOf({ reads: { r: { ...whole.reads['by-search'], use: undefined, call } } as unknown as AgentPackage['reads'] })
  yield pair('a knowledge base is asked for facts', ofBase({ search: '${input.question}', limit: 5 }), ofBase({ ask_facts: '${input.question}', limit: 5 }))
  yield pair('the facts are asked for something else, and more of them', ofBase({ ask_facts: '${input.question}', limit: 5 }), ofBase({ ask_facts: 'orders of ${input.question}', limit: 50 }))
  const rule = (way: Partial<Rule>) => versionOf({ rules: { r: { ...whole.rules['may-close'], table: undefined, ...way } as Rule } })
  yield pair('a rule for one more field', rule({ expressions: { a: 'true' } }), rule({ expressions: { a: 'true', b: 'true' } }))
  const table = (more: object) => versionOf({ rules: { r: { ...whole.rules['may-close'], expressions: undefined, output: { type: 'object', properties: { level: { type: 'string', enum: ['low', 'high'] } } }, table: { rows: [{ id: 'one', when: {}, then: { level: 'low' } }], ...more } } as Rule } })
  yield pair('the most important row decides', table({ fits: 'first' }), table({ fits: 'priority', order: { level: ['high', 'low'] } }))
  yield pair('the upper row decides', table({ fits: 'priority', order: { level: ['high', 'low'] } }), table({ fits: 'first' }))
  yield pair('a person decides no more', rule({ decided_by: 'role:a' }), rule({ expressions: { a: 'true' } }))
  const tested = (one: Partial<PackageTest>) => versionOf({ tests: { t: { ...whole.tests['one-agent'], workflow: undefined, agent: undefined, ...one } as PackageTest } })
  const locked = (...protect: ProtectInTest[]) => tested({ workflow: 'w', ...(protect.length > 0 && { protect }) })
  yield pair('a test with something that is locked', locked(), locked({ at: 'a', do: 'encrypt', way: 'openpgp', key: 'k' }))
  yield pair('a test with something else that is locked', locked({ at: 'a', do: 'encrypt', way: 'openpgp', key: 'k' }), locked({ at: 'b', do: 'sign', of: 'a', way: 'ed25519', key: 'k' }))
  yield pair('a test of an agent', tested({ workflow: 'w' }), tested({ agent: 'a' }))
  yield pair('a test of a rule', tested({ rule: 'r' }), tested({ action: 'a' }))
  yield pair('a test of another rule', tested({ rule: 'r' }), tested({ rule: 's' }))
  const field = (more: object) => versionOf({ agents: { a: { ...whole.agents.helper, output: { type: 'object', properties: { x: { type: 'string', format: 'decimal', ...more } } } } } as unknown as AgentPackage['agents'] })
  const written = (more: object) => versionOf({ agents: { a: { ...whole.agents.helper, output: { type: 'object', properties: { x: { type: 'string', ...more } } } } } as unknown as AgentPackage['agents'] })
  yield pair('a text has to be SQL', written({}), written({ format: 'sql', database: 'mysql' }))
  yield pair('SQL can be any text', written({ format: 'sql', database: 'mysql' }), written({}))
  yield pair('another field names the currency', field({ currency_field: 'a' }), field({ currency_field: 'b' }))
  const { turnover } = models.find(({ name }) => name === 'v1/sales')!.model.numbers
  const number = (day: string | undefined) => versionOf({ numbers: { turnover: { ...turnover!, known: undefined, day } } })
  yield pair('a number of any day', number('order_day'), number(undefined))
  yield pair('a number by another day', number('order_day'), number('shipped_day'))
  const manifest = (name: string) => versionOf({ manifest: { ...whole.manifest, name } })
  yield pair('another name of the package', manifest('a'), manifest('b'))
  yield pair('another reserve', versionOf({ models: { models: { a: { reserve: 'b' } } } }), versionOf({ models: { models: { a: { reserve: 'c' } } } }))
  const zone = (time_zone: string) => versionOf({ workflows: { w: { id: 'w', title: 'W', triggers: [{ id: 't', kind: 'schedule', cron: '0 6 * * *', time_zone }], steps: [] as Step[] } as unknown as Workflow } })
  yield pair('another time zone', zone('UTC'), zone('Europe/Berlin'))
  const start = (version: string) => versionOf({ workflows: { w: { id: 'w', title: 'W', triggers: [{ id: 't', kind: 'app', connection: 'to-do', start: 'task-finished', version }], steps: [] as Step[] } as unknown as Workflow } })
  yield pair('another version of a start', start('1'), start('2'))
  const policy = (id: string, text: string) => versionOf({ policies: { [id]: text } })
  yield pair('another statement', policy('p', 'permit (principal, action, resource);'), policy('p', 'forbid (principal, action, resource);'))
  yield pair('one more statement', policy('p', 'permit (principal, action, resource);'), policy('p', 'permit (principal, action, resource); forbid (principal, action, resource) when { true };'))
  yield pair('a policy that is none', policy('p', 'permit (principal, action, resource);'), policy('p', 'permit everybody'))
  yield pair('another name of a policy', policy('p', 'permit (principal, action, resource);'), policy('q', 'permit (principal, action, resource);'))
  const told = (from: string, to: string) =>
    versionOf({ facts: { d: { id: 'd', things: { [from]: { kind: 'person', name: 'A' }, [to]: { kind: 'person', name: 'B' } }, facts: [{ id: 'f', from, link: 'l', to, words: 'A knows B.', state: 'draft' }] } } })
  yield pair('a fact about other things', told('a', 'b'), told('c', 'd'))
  const judge = (way: Partial<PackageJudge>) => versionOf({ judges: { j: { id: 'j', title: 'J', ...way } } })
  const [asked, ready, checked] = [judge({ question: 'Is it kind?', scale: 'yes_no' }), judge({ ready: 'tone', version: 1 }), judge({ check: { kind: 'language', language: 'de' } })]
  yield pair('a ready judge instead of a question', asked, ready)
  yield pair('a program instead of a model', ready, checked)
  yield pair('a program of the package instead of a question', asked, judge({ code: { language: 'python', script: 'sums' } }))
  const script = (id: string, text: string) => versionOf({ python: { [id]: text } })
  yield pair('another line in a script', script('s', 'def run(input):\n    return 1\n'), script('s', 'def run(input):\n    return 2\n'))
  yield pair('another name of a script', script('s', 'def run(input):\n    return 1\n'), script('t', 'def run(input):\n    return 1\n'))
  yield pair('a new script', versionOf({}), script('s', 'def run(input):\n    return 1\n'))
  const box = { kind: 'script', language: 'python', script: 's', output: { type: 'integer' } }
  const takes = { input: { type: 'object', properties: { a: { type: 'string' } } } }
  yield pair('a script gets something', step(box), step({ ...box, ...takes }))
  yield pair('a script gets nothing more', step({ ...box, ...takes }), step(box))
  yield pair('a script in another language', script('s', 'def run(input):\n    return 1\n'), versionOf({ javascript: { s: 'export const run = () => 1\n' } }))
  const files = (one: Record<string, string>) => versionOf({ skillFiles: one as AgentPackage['skillFiles'] })
  yield pair('another line in a file of a skill', files({ 's/a.md': 'One.' }), files({ 's/a.md': 'Two.' }))
  yield pair('another name of a file of a skill', files({ 's/a.md': 'One.' }), files({ 's/b.md': 'One.' }))
  yield pair('a new file of a skill', versionOf({}), files({ 's/a.md': 'One.' }))
  const template = (one: Record<string, string>) => versionOf({ templates: one })
  const rowsOf = (one: Record<string, string>) => versionOf({ tables: one })
  yield pair('a table with other rows', rowsOf({ offices: 'town\nBonn\n' }), rowsOf({ offices: 'town\nBonn\nGraz\n' }))
  yield pair('another name of a table', rowsOf({ offices: 'town\nBonn\n' }), rowsOf({ branches: 'town\nBonn\n' }))
  yield pair('a new table', versionOf({}), rowsOf({ offices: 'town\nBonn\n' }))
  yield pair('another template under the same name', template({ 'a.docx': 'One.' }), template({ 'a.docx': 'Another.' }))
  yield pair('another name of a template', template({ 'a.docx': 'One.' }), template({ 'b.docx': 'One.' }))
  yield pair('a new template', versionOf({}), template({ 'a.docx': 'One.' }))
  const writes = (one: object) => step({ kind: 'write-file', name: 'a', ...one })
  yield pair('a text in place of a template', writes({ template: 'a.docx' }), writes({ content: 'One.', as: 'md', language: 'de' }))
  yield pair('blocks in place of a template', writes({ template: 'a.docx' }), writes({ blocks: [{ heading: 'One.' }], as: 'html', language: 'de' }))
  yield pair('a value in a shape in place of a template', writes({ template: 'a.docx' }), writes({ value: '${input.question}', shape: { type: 'object', properties: { a: { type: 'string' } } } }))
  yield pair('a list in place of a text', writes({ content: 'One.' }), writes({ rows: '${input.a}', columns: [{ field: 'a' }] }))
  // the map over several sources
  const thing = (one: object) => versionOf({ things: { t: { id: 't', title: 'T', in: { a: { object: 'o', key: 'k' }, b: { object: 'o', key: 'k' } }, ...one } as unknown as MapThing } })
  const part = (one: object) => thing({ in: { a: { object: 'o', key: 'k', ...one } } })
  yield pair('a thing of one source has a part that leads', part({}), thing({ leading: 'a' }))
  yield pair('another part leads', thing({ leading: 'a' }), thing({ leading: 'b' }))
  yield pair('another part counts for a field', thing({ leads: { name: 'a' } }), thing({ leads: { name: 'b' } }))
  yield pair('a field of the thing is another one there', part({ fields: { name: 'a' } }), part({ fields: { name: 'b' } }))
  yield pair('another sign stands between the fields of a key', part({ key: ['k', 'l'], join: '-' }), part({ key: ['k', 'l'], join: '/' }))
  yield pair('a sign stands between the fields of a key', part({ key: ['k', 'l'] }), part({ key: ['k', 'l'], join: '-' }))
  for (const [name, one, other] of [['after', '-', '/'], ['before', '-', '/'], ['only', 'digits', 'letters_and_digits']] as const) yield pair(`another way to read a key: ${name}`, part({ [name]: one }), part({ [name]: other }))
  yield pair('a match finds the partners, and no rule', part({ zeros: 'none' }), part({ match: 'debtor-account' }))
  yield pair('a rule finds the partners, and no match', part({ match: 'debtor-account' }), part({ zeros: 'none' }))
  yield pair('another match finds the partners', part({ match: 'debtor-account' }), part({ match: 'another-one' }))
  yield pair('a row with a new number belongs to that one', part({}), part({ moved_to: 'l' }))
  yield pair('the new number stands in another field', part({ moved_to: 'l' }), part({ moved_to: 'm' }))
  yield pair('of several rows the first one counts', part({}), part({ first_by: 'd' }))
  yield pair('another day says which row is the first', part({ first_by: 'd' }), part({ first_by: 'e' }))
  yield pair('fewer rows without a partner are said beside a number', part({}), part({ missing: { beside: 10 } }))
  yield pair('a number shows with more rows that have no partner', part({ missing: { no_number: 30 } }), part({ missing: { no_number: 60 } }))
  const link = (from: object, to: object) => versionOf({ links: { l: { id: 'l', title: 'L', from, to, many: 'from' } as unknown as Link } })
  const [object, ofThing] = [{ object: 'o', fields: ['a'] }, { thing: 't' }]
  yield pair('a link begins at a thing', link(object, object), link(ofThing, object))
  yield pair('a link ends at a thing', link(object, object), link(object, ofThing))
  yield pair('the key at the end of a link is read', link(ofThing, object), link(ofThing, { ...object, key_rule: { zeros: 'none' } }))
  const figure = (one: object) => versionOf({ numbers: { n: { id: 'n', title: 'N', formula: 'sum(a)', ...one } as unknown as PackageNumber } })
  yield pair('somebody says that the tax is in a number', figure({ object: 'o' }), figure({ object: 'o', tax: 'included' }))
  yield pair('the tax is no longer in a number', figure({ object: 'o', tax: 'included' }), figure({ object: 'o', tax: 'excluded' }))
  yield pair('a number over a thing in place of an object', figure({ object: 'o' }), figure({ thing: 't' }))
  yield pair('another day says which rate counts', figure({ thing: 't', rates: { object: 'r' } }), figure({ thing: 't', rates: { object: 'r', day: 'd' } }))
  yield pair('a word of another language', versionOf({ words: { w: word('en') } }), versionOf({ words: { w: word('de') } }))
  const ofYear = (business_year?: object) => versionOf({ words: { w: { ...word('en'), ...(business_year && { business_year }) } as unknown as MapWord } })
  yield pair('the business year begins in October', ofYear(), ofYear({ begins_in: 10 }))
  yield pair('the business year begins in April, and is called after the year before', ofYear({ begins_in: 10, called_after: 'end' }), ofYear({ begins_in: 4, called_after: 'start' }))
  const ofDays = (working_days?: object) => versionOf({ words: { w: { ...word('en'), ...(working_days && { working_days }) } as unknown as MapWord } })
  yield pair('the working days are counted without the holidays of Berlin', ofDays(), ofDays({ holidays: 'de-be' }))
  yield pair('Saturday is a working day, and the company is closed on two days', ofDays({ holidays: 'de-be' }), ofDays({ week: ['mon', 'tue', 'wed', 'thu', 'fri', 'sat'], holidays: 'de-be', days_off: ['2026-12-24', '2026-12-31'] }))
  yield pair('no policy', policy('p', 'permit (principal, action, resource);'), versionOf({}))
}
