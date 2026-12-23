/**
 * The two kinds of automation of ServiceNow in words (DBR-9): the older workflows, a drawing of activities with transitions
 * between them (`wf_*`), and the flows of Flow Designer, a list of steps inside each other (`sys_hub_*`). Browser-safe and
 * free of Node imports.
 */
import { gunzipText } from '../packed.ts'
import { originOf, field, isOff, isTrue, lengthWords, ownScript, plainText, sets, shown, type NowRecords, type NowRecord } from './servicenow-records.ts'
import { conditionWords, SYS_ID_RE } from './servicenow-query.ts'
import { alsoIf, quotedName, small, type ExportObject } from './words.ts'

/** Values shown of a step, and the longest one. */
const VALUES_MAX = 12
const VALUE_CHARS = 300

/** A value that somebody gave a step. */
interface Given {
  label: string
  value: string
  /** What the platform shows for it. */
  shown: string
}

/** Steps as they are collected, with the programs in them. */
interface Course {
  lines: string[]
  code: { what: string; text: string }[]
  conditions: number
}

const PERSON_RE = /\b(?:users?|person|approvers?|assigned[ _]to|caller|recipients?|requested[ _](?:for|by)|to|cc|bcc)\b/i

/** The value of a step in words, or null when it is empty or belongs behind the steps. `at`: the number of the step. */
function givenWords(x: NowRecords, table: string, given: Given, at: string, course: Course): string | null {
  const { value, label } = given
  if (!value.trim() || value === 'false') return null
  if (/\n/.test(value.trim()) || /script/i.test(label)) {
    const text = ownScript(value)
    if (text) course.code.push({ what: `Script of step ${at}${/^script$/i.test(label) ? '' : ` for ${label}`}`, text })
    return text ? `${label}: the script below` : null
  }
  const ids = value.split(',').map(v => v.trim()).filter(Boolean)
  if (ids.every(id => SYS_ID_RE.test(id))) {
    const names = ids.map(id => (x.knows(id) ? x.record(id) : PERSON_RE.test(label) ? 'a named person' : given.shown && ids.length === 1 && !/user/i.test(label) ? quotedName(given.shown) : `the record ${id}`))
    return `${label}: ${[...new Set(names)].join(', ')}`
  }
  const approval = [...value.matchAll(/([UG])\[([^\]]*)\]/g)]
  if (/^(?:Approves|Rejects|ApprovesRejects)/.test(value) && approval.length > 0) {
    return `by ${[...new Set(approval.map(([, kind, who = '']) => (kind === 'G' ? x.groups(who).map(g => `the ${g}`).join(', ') : who.includes('{{') ? who.replace(/[{}]/g, '') : 'named persons')))].join(' or ')}`
  }
  // the values that a step gives a record are kept as a condition is, and none of them is compared
  const set = /^(?:values|fields|field values|template)$/i.test(label) ? sets(x, table, value) : []
  if (set.length > 0) return set.join('; ')
  if (/\^|^\{?\{?[a-z][\w.]*\}?\}?(?:=|!=|[<>]|IS|IN|LIKE)/.test(value)) return `${label}: ${conditionWords(value, table, x)}`
  // a name of a person that the platform shows is left out with the address
  const text = plainText(value).replace(/\{\{([^{}]+)\}\}/g, '$1')
  return `${label}: ${text.length > VALUE_CHARS ? `${text.slice(0, VALUE_CHARS)}…` : text}`
}

/** The values of a step or a trigger: those in its own packed field, and those that are records of their own. */
function givenOf(x: NowRecords, record: NowRecord): Given[] {
  const out: Given[] = []
  for (const name of ['values', 'trigger_inputs', 'inputs']) {
    const text = field(record, name)
    if (text) out.push(...packedValues(text))
  }
  for (const value of x.partsOf('sys_variable_value', 'document_key', record.id)) out.push({ label: shown(value, 'variable') || field(value, 'variable'), value: field(value, 'value'), shown: '' })
  return out
}

const PACKED_BYTES = 2 * 1024 * 1024
/** The values that Flow Designer keeps in one field: a list in JSON, as it is or packed with gzip and written in base64. */
export function packedValues(text: string): Given[] {
  try {
    let json = text.trim()
    if (/^H4sI/.test(json)) {
      json = gunzipText(Uint8Array.from(atob(json.replace(/\s+/g, '')), c => c.charCodeAt(0)), PACKED_BYTES) ?? '[]'
    }
    const read = JSON.parse(json) as unknown
    const list = Array.isArray(read) ? read : read && typeof read === 'object' ? Object.values(read).filter(Array.isArray).flat() : []
    return list.flatMap((v): Given[] => {
      if (!v || typeof v !== 'object') return []
      const { name, value, displayValue, parameter } = v as Record<string, unknown>
      if (typeof name !== 'string') return []
      const label = (parameter as { label?: unknown } | undefined)?.label
      return [{ label: typeof label === 'string' && label ? label : name, value: typeof value === 'string' ? value : value === undefined || value === null ? '' : String(value), shown: typeof displayValue === 'string' ? displayValue : '' }]
    })
  } catch {
    return []
  }
}

const isNamed = (given: Given, ...names: string[]): boolean => names.includes(given.label.toLowerCase().replace(/[ _]+/g, '_'))
const pick = (all: readonly Given[], ...names: string[]): string => all.find(g => isNamed(g, ...names) && g.value)?.value ?? ''

// ── workflows ───────────────────────────────────────────────────────────────

/** What a transition's own condition says when it only follows the result of its activity. */
const RESULT_RE = /^\s*(?:return\s+)?activity\.result\s*={2,3}\s*['"][^'"]*['"]\s*;?\s*$|^\s*(?:true|1)\s*;?\s*$|^\s*$/

export function readWorkflow(x: NowRecords, r: NowRecord): ExportObject[] {
  const versions = x.partsOf('wf_workflow_version', 'workflow', r.id)
  const version = versions.find(v => isTrue(v, 'published')) ?? versions[versions.length - 1]
  const table = version ? field(version, 'table') : ''
  const course: Course = { lines: [], code: [], conditions: 0 }
  if (version) workflowSteps(x, version, table, course)
  const condition = version ? x.condition(version, 'condition', table) : ''
  return automation(x, r, 'Workflow', field(r, 'name'), course, {
    table: table === 'global' ? '' : table,
    condition,
    starts: table && table !== 'global' ? `a record of ${x.table(table)} is created${alsoIf(condition)}` : 'a program starts it',
    off: version && !isTrue(version, 'published') ? 'inactive: it is not published' : version && isOff(version) ? 'inactive' : undefined,
    note: field(r, 'description') || (version ? field(version, 'description') : ''),
    ...(version ? {} : { missing: 'Its steps are not in this export.' }),
  })
}

function workflowSteps(x: NowRecords, version: NowRecord, table: string, course: Course): void {
  const activities = x.partsOf('wf_activity', 'workflow_version', version.id)
  const kindOf = (a: NowRecord): string => shown(a, 'activity_definition') || field(a, 'name')
  const byId = new Map(activities.map(a => [a.id, a] as const))
  const ways = new Map(activities.map(a => [a.id, x.partsOf('wf_transition', 'from', a.id).filter(t => byId.has(field(t, 'to')))] as const))
  const isMark = (a: NowRecord): boolean => /^(?:begin|end)$/i.test(kindOf(a))
  // from the start on, each step before those it leads to
  const order: NowRecord[] = []
  const seen = new Set<string>()
  const queue = activities.filter(a => /^begin$/i.test(kindOf(a)))
  if (queue.length === 0) queue.push(...activities.filter(a => x.partsOf('wf_transition', 'to', a.id).length === 0))
  while (queue.length > 0) {
    const a = queue.shift()!
    if (seen.has(a.id)) continue
    seen.add(a.id)
    order.push(a)
    queue.push(...ways.get(a.id)!.map(t => byId.get(field(t, 'to'))!))
  }
  const lost = activities.filter(a => !seen.has(a.id))
  const steps = [...order, ...lost].filter(a => !isMark(a))
  const number = new Map(steps.map((a, i) => [a.id, String(i + 1)] as const))
  const goes = (t: NowRecord): string => {
    const to = byId.get(field(t, 'to'))!
    return isMark(to) ? 'it ends' : `go to ${number.get(to.id)!}. ${field(to, 'name')}`
  }
  steps.forEach((a, i) => {
    if (lost.length > 0 && a === lost.find(l => !isMark(l))) course.lines.push('No way from the start leads to the steps below.')
    const [kind, at] = [kindOf(a), String(i + 1)]
    const given = givenOf(x, a)
    const asked = conditionWords(pick(given, 'condition', 'wait_condition'), table, x)
    const waits = /^(?:timer|wait)/i.test(kind)
    const length = lengthWords(pick(given, 'timer', 'duration', 'timer_duration', 'wait_time'))
    const name = field(a, 'name') && field(a, 'name') !== kind ? `: ${field(a, 'name')}` : ''
    course.lines.push(waits ? `${at}. Wait${name}${asked ? `, until ${asked}` : length ? `, for ${length}` : ''}` : `${at}. ${kind}${name}`)
    if (waits) course.conditions++
    const used = new Set(['condition', 'wait_condition', ...(waits ? ['timer', 'duration', 'timer_duration', 'wait_time', 'timer_type'] : [])])
    for (const g of given.filter(g => !isNamed(g, ...used)).slice(0, VALUES_MAX)) {
      const words = givenWords(x, table, g, at, course)
      if (words) course.lines.push(`   ${words}`)
    }
    const conditions = new Map(x.partsOf('wf_condition', 'activity', a.id).map(c => [c.id, c] as const))
    for (const way of ways.get(a.id)!) {
      const c = conditions.get(field(way, 'condition'))
      const label = c ? field(c, 'name') : ''
      const own = c ? field(c, 'condition') : ''
      const of = label ? ` ("${label}")` : ''
      const said = !RESULT_RE.test(own) ? `\`${own.trim()}\`` : asked && !waits && /^(?:yes|true)$/i.test(label) ? asked : ''
      if (said) course.conditions++
      if (said) course.lines.push(`   - If ${said}${of}: ${goes(way)}`)
      else if (asked && !waits && /^(?:no|false)$/i.test(label)) course.lines.push(`   - Otherwise${of}: ${goes(way)}`)
      else if (label && !/^always$/i.test(label)) course.lines.push(`   - ${label}: ${goes(way)}`)
      // the step that comes next is not said, nor that the workflow ends behind its last one
      else if (ways.get(a.id)!.length > 1 || (number.get(field(way, 'to')) ?? String(steps.length + 1)) !== String(i + 2)) course.lines.push(`   - Then ${goes(way)}`)
    }
  })
}

/** A workflow or a flow. It is a rule itself when it starts on a condition, or when none of its steps has one. */
function automation(
  x: NowRecords, r: NowRecord, what: string, name: string, course: Course,
  of: { table: string; condition: string; starts: string; off?: string; note: string; missing?: string },
): ExportObject[] {
  const isRule = of.condition !== '' || course.conditions === 0
  return [
    {
      what, name, origin: originOf(r, of.table), type: r.table, id: r.id, note: of.note,
      ...(of.table ? { on: x.table(of.table) } : {}),
      ...(isOff(r) ? { off: 'inactive' } : of.off ? { off: of.off } : {}),
      when: of.starts,
      ...(isRule && !of.missing && course.lines.length > 0 ? { then: 'the steps below run' } : {}),
      more: of.missing ? [of.missing] : course.lines.length === 0 ? ['It has no steps.'] : [],
      steps: course.lines,
      code: course.code,
    },
  ]
}

// ── flows ───────────────────────────────────────────────────────────────────

const RECORD_TRIGGERS: Readonly<Record<string, string>> = {
  record_create: 'created', created: 'created', record_update: 'updated', updated: 'updated', record_create_or_update: 'created or updated', created_or_updated: 'created or updated',
}

export function readFlow(x: NowRecords, r: NowRecord): ExportObject[] {
  // an update set can hold the steps of the flow itself, of its last version, or of both
  const ids = [r.id, field(r, 'latest_snapshot'), field(r, 'master_snapshot')].filter(Boolean)
  const partsOf = (...tables: string[]): NowRecord[] => {
    for (const id of ids) {
      const parts = tables.flatMap(table => x.partsOf(table, 'flow', id))
      if (parts.length > 0) return parts
    }
    return []
  }
  const trigger = partsOf('sys_hub_trigger_instance_v2', 'sys_hub_trigger_instance')[0]
  const inputs = trigger ? givenOf(x, trigger) : []
  const table = pick(inputs, 'table', 'table_name')
  const condition = conditionWords(pick(inputs, 'condition'), table, x)
  const type = trigger ? (field(trigger, 'trigger_type') || shown(trigger, 'trigger_definition') || field(trigger, 'name')).toLowerCase().replace(/[ .]+/g, '_') : ''
  const isSubflow = field(r, 'type') === 'subflow'
  const at = pick(inputs, 'time', 'run_time')
  const starts = isSubflow
    ? 'another flow or a program starts it'
    : RECORD_TRIGGERS[type]
      ? `a record of ${x.table(table)} is ${RECORD_TRIGGERS[type]}${alsoIf(condition)}`
      : /^(?:daily|weekly|monthly|repeat|run_once|once)$/.test(type)
        ? `it is time: ${type.replace('_', ' ')}${at ? ` at ${/(\d\d:\d\d)(?::\d\d)?$/.exec(at)?.[1] ?? at}` : ''}`
        : type === 'service_catalog' || type === 'servicecatalog' ? 'somebody orders an item of the catalog that names it' : type ? `${small(type.replace(/_/g, ' '))} starts it` : 'nothing that this export says starts it'
  const steps = partsOf(
    'sys_hub_action_instance_v2', 'sys_hub_action_instance', 'sys_hub_flow_logic_instance_v2', 'sys_hub_flow_logic', 'sys_hub_sub_flow_instance_v2', 'sys_hub_sub_flow_instance',
  ).sort((a, b) => Number(field(a, 'order')) - Number(field(b, 'order')))
  const course: Course = { lines: [], code: [], conditions: 0 }
  flowSteps(x, table, steps, course)
  return automation(x, r, isSubflow ? 'Subflow' : 'Flow', field(r, 'name'), course, { table, condition, starts, note: field(r, 'description'), ...(isOff(r) || field(r, 'status') === 'draft' ? { off: 'inactive' } : {}) })
}

/** Steps inside each other that are followed. */
const DEEP = 12

function flowSteps(x: NowRecords, table: string, all: readonly NowRecord[], course: Course): void {
  const idOf = (s: NowRecord): string => field(s, 'ui_id') || s.id
  const known = new Set(all.map(idOf))
  const inside = (id: string): NowRecord[] => all.filter(s => (known.has(field(s, 'parent_ui_id')) ? field(s, 'parent_ui_id') : '') === id)
  const write = (steps: readonly NowRecord[], above: string, depth: number): void => {
    const pad = '   '.repeat(depth)
    steps.forEach((s, i) => {
      const at = `${above}${i + 1}`
      const given = givenOf(x, s)
      const below = depth < DEEP ? inside(idOf(s)) : []
      const range = below.length === 0 ? 'nothing follows' : below.length === 1 ? `step ${at}.1` : `steps ${at}.1 to ${at}.${below.length}`
      const asked = conditionWords(pick(given, 'condition'), table, x)
      const logic = s.table.startsWith('sys_hub_flow_logic') ? (shown(s, 'logic_definition') || field(s, 'name') || field(s, 'type')).toLowerCase() : ''
      const label = pick(given, 'condition_name', 'label') || field(s, 'display_text') || field(s, 'comment')
      const named = label ? `: ${plainText(label)}` : ''
      const left = new Set(['condition', 'condition_name', 'label'])
      if (logic === 'if' || logic === 'else if' || logic === 'elseif') {
        course.lines.push(`${pad}${at}. ${logic === 'if' ? 'Decision' : 'Else a decision'}${named}`, `${pad}   - If ${asked || 'its condition holds'}: ${range}`)
        course.conditions++
      } else if (logic === 'else') course.lines.push(`${pad}${at}. Otherwise: ${range}`)
      else if (logic.includes('until')) {
        course.lines.push(`${pad}${at}. Repeat until ${asked || 'its condition holds'}: ${range}`)
        course.conditions++
      } else if (logic === 'for each' || logic === 'foreach') {
        course.lines.push(`${pad}${at}. For each of ${pick(given, 'items', 'records').replace(/[{}]/g, '') || 'the records'}: ${range}`)
        left.add('items').add('records')
      } else if (logic.startsWith('wait')) {
        const length = lengthWords(pick(given, 'duration', 'wait_duration'))
        course.lines.push(`${pad}${at}. Wait${named}${asked ? `, until ${asked}` : length ? `, for ${length}` : ''}`)
        course.conditions++
        left.add('duration').add('wait_duration')
      } else {
        const kind = logic ? shown(s, 'logic_definition') || logic : shown(s, 'action_type') || shown(s, 'action_type_parent') || shown(s, 'subflow') || field(s, 'action_type') || 'Action'
        const waits = /^wait/i.test(kind)
        course.lines.push(waits ? `${pad}${at}. Wait${named || `: ${kind}`}${asked ? `, until ${asked}` : ''}` : `${pad}${at}. ${kind}${named}`)
        if (waits) course.conditions++
        else left.delete('condition')
      }
      for (const g of given.filter(g => !isNamed(g, ...left)).slice(0, VALUES_MAX)) {
        const words = givenWords(x, table, g, at, course)
        if (words) course.lines.push(`${pad}   ${words}`)
      }
      write(below, `${at}.`, depth + 1)
    })
  }
  write(inside(''), '', 0)
}
