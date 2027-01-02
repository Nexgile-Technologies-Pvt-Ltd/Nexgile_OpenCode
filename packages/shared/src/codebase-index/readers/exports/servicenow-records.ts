/**
 * The records of an export of ServiceNow, and the names of what they point to (servicenow.ts). Browser-safe and free of Node
 * imports.
 */
import { attributesOf, checkedXml, textOf, type XmlElement } from '../../xml-elements.ts'
import type { ObjectOrigin } from '../rules-text.ts'
import { conditionWords, SYS_ID_RE, type FieldNames } from './servicenow-query.ts'
import { quotedName } from './words.ts'

/** A record of the export. */
export interface NowRecord {
  table: string
  id: string
  fields: ReadonlyMap<string, XmlElement>
  /** The export takes it away. */
  removed: boolean
}

// ── the records ─────────────────────────────────────────────────────────────

/** Elements of one kind of record inside each other that are looked through for records. */
const NESTED = 4

/** The records in `of`: its elements that say what is done with them. */
function recordsIn(of: XmlElement, depth = 0): NowRecord[] {
  return of.children.flatMap(element => {
    const action = attributesOf(element).get('action')
    if (action === undefined || element.children.every(c => c.children.length > 0)) return depth < NESTED ? recordsIn(element, depth + 1) : []
    const fields = new Map(element.children.map(c => [c.name, c] as const))
    return [{ table: element.name, id: textOf(element, 'sys_id'), fields, removed: action.toUpperCase().startsWith('DELETE') }]
  })
}

export const field = (record: NowRecord, name: string): string => record.fields.get(name)?.text ?? ''
/** What a list shows for a reference: the name of what it points to. */
export const shown = (record: NowRecord, name: string): string => {
  const element = record.fields.get(name)
  return element ? (attributesOf(element).get('display_value') ?? '') : ''
}
export const isTrue = (record: NowRecord, name: string): boolean => field(record, name) === 'true'
export const isOff = (record: NowRecord): boolean => field(record, 'active') === 'false'

// ── what the platform delivers ──────────────────────────────────────────────

const OWN_NAME_RE = /^(?:x|u)_/
/** Packages of ServiceNow: `com.snc.incident`, `sn_hr_core`. A company's own begin with `x_` and its prefix. */
const VENDOR_PACKAGE_RE = /^(?:com\.|sn[a-z]*_|now\b|@?servicenow)/i
/** The accounts that ServiceNow's own delivery works with: they are compared, never shown. */
const VENDOR_ACCOUNT_RE = /^(?:system|maint|glide\.maint|.*@(?:snc|servicenow)(?:\.com)?)$/i

/** Whether the platform delivers a record so, the company changed it, or made it. `names`: the table and the field it is about. */
export function originOf(record: NowRecord, ...names: string[]): ObjectOrigin {
  if (names.some(name => OWN_NAME_RE.test(name))) return 'custom'
  const sources = ['sys_package', 'sys_scope'].map(name => {
    const element = record.fields.get(name)
    return element ? (attributesOf(element).get('source') ?? '') : ''
  })
  if (sources.some(source => OWN_NAME_RE.test(source))) return 'custom'
  const delivered = sources.some(source => VENDOR_PACKAGE_RE.test(source)) || VENDOR_ACCOUNT_RE.test(field(record, 'sys_created_by'))
  if (!delivered) return 'custom'
  return VENDOR_ACCOUNT_RE.test(field(record, 'sys_updated_by')) ? 'standard' : 'configured'
}

// ── the names in an export ──────────────────────────────────────────────────

/** The records of an export, with the labels of its tables, fields and choices. */
export class NowRecords implements FieldNames {
  readonly records: NowRecord[]
  private readonly labels = new Map<string, string>()
  private readonly choices = new Map<string, string>()
  private readonly named = new Map<string, string>()
  private readonly people = new Set<string>()
  private readonly byTable = new Map<string, NowRecord[]>()
  /** Records whose XML is damaged. */
  damaged = 0

  constructor(root: XmlElement) {
    this.records = root.name === 'record_update' ? recordsIn(root) : this.unloaded(root)
    for (const record of this.records) this.keepNames(record)
  }

  /** The records of an `unload`: each as it is, or in the payload of an update. */
  private unloaded(root: XmlElement): NowRecord[] {
    return root.children.flatMap(element => {
      if (element.name !== 'sys_update_xml') return recordsIn({ ...root, children: [element] })
      const payload = checkedXml(textOf(element, 'payload'))
      if ('problem' in payload) {
        this.damaged++
        return []
      }
      const records = recordsIn({ ...payload.root, children: [payload.root] })
      const removed = textOf(element, 'action').toUpperCase() === 'DELETE'
      return removed ? records.map(r => ({ ...r, removed: true })) : records
    })
  }

  private keepNames(record: NowRecord): void {
    const { table } = record
    const own = this.byTable.get(table)
    if (own) own.push(record)
    else this.byTable.set(table, [record])
    // English names what it can; what has a text in another language only, such as in a company that works in Chinese, takes that
    const english = !field(record, 'language') || field(record, 'language').startsWith('en')
    const keepLabel = (labels: Map<string, string>, key: string): void => {
      if (field(record, 'label') && (english || !labels.has(key))) labels.set(key, field(record, 'label'))
    }
    if (table === 'sys_user') this.people.add(record.id)
    else if (field(record, 'name') && SYS_ID_RE.test(record.id)) this.named.set(record.id, field(record, 'name'))
    if (table === 'sys_db_object' && field(record, 'label')) this.labels.set(field(record, 'name'), field(record, 'label'))
    if (table === 'sys_dictionary' && field(record, 'column_label')) this.labels.set(fieldKey(field(record, 'name'), field(record, 'element')), field(record, 'column_label'))
    if (table === 'sys_documentation') keepLabel(this.labels, fieldKey(field(record, 'name'), field(record, 'element')))
    if (table === 'sys_choice') keepLabel(this.choices, `${fieldKey(field(record, 'name'), field(record, 'element'))}=${field(record, 'value')}`)
    for (const name of ['group', 'assignment_group', 'sys_user_group', 'sys_user_role']) {
      if (SYS_ID_RE.test(field(record, name)) && shown(record, name)) this.named.set(field(record, name), shown(record, name))
    }
    // a list shows its names in the order of its ids; a name with a comma in it leaves the ids as they are
    const [groups, names] = [field(record, 'recipient_groups').split(','), shown(record, 'recipient_groups').split(/, ?/)]
    if (names.length === groups.length) groups.forEach((id, n) => SYS_ID_RE.test(id.trim()) && names[n] && this.named.set(id.trim(), names[n]))
  }

  // ── names ──

  table(name: string): string {
    const label = this.labels.get(fieldKey(name, ''))
    return !name ? 'any table' : label ? `${label} (${name})` : name
  }

  field(table: string, name: string): string {
    const label = this.labels.get(fieldKey(table, name))
    return label ? `${label} (${name})` : name
  }

  value(table: string, name: string, value: string): string | undefined {
    return this.choices.get(`${fieldKey(table, name)}=${value}`)
  }

  record(id: string): string {
    return this.people.has(id) ? 'a named person' : this.named.has(id) ? quotedName(this.named.get(id)!) : `the record ${id}`
  }

  /** Whether the export says what the record with this id is. */
  knows(id: string): boolean {
    return this.people.has(id) || this.named.has(id)
  }

  condition(record: NowRecord, name: string, table: string): string {
    return conditionWords(field(record, name), table, this)
  }

  /** The records of `table` whose field `name` points to `id`. */
  partsOf(table: string, name: string, id: string): NowRecord[] {
    return (this.byTable.get(table) ?? []).filter(r => !r.removed && id !== '' && field(r, name) === id)
  }

  /** What the ids and names of a list point to, without the people among them. */
  groups(list: string): string[] {
    return list.split(',').filter(Boolean).map(id => `group ${this.knows(id.trim()) ? this.record(id.trim()) : id.trim()}`)
  }

  /** The records of `table`, in their order. */
  inTable(table: string): readonly NowRecord[] {
    return this.byTable.get(table) ?? []
  }

  /** A value that a rule gives a field. */
  set(table: string, name: string, value: string): string {
    const label = this.value(table, name, value)
    if (SYS_ID_RE.test(value)) return this.record(value)
    return label ? `${value} ("${label}")` : /^-?[\d.]+$|^(?:true|false)$|^javascript:/.test(value) ? value : value === '' ? 'nothing' : `"${value}"`
  }
}

const fieldKey = (table: string, name: string): string => `${table}.${name === 'NULL' ? '' : name}`

/** A program that somebody wrote; '' for an empty one, or the one that a new record starts with. */
export function ownScript(text: string): string {
  const without = text.replace(/\/\*[^]*?\*\/|\/\/[^\n]*/g, '')
  const inside = /^\s*(?:\(\s*)?function\s*(?:\w+\s*)?\([^)]*\)\s*\{([^]*)\}\s*(?:\)\s*)?(?:\([^)]*\)\s*)?(?:;\s*)?$/.exec(without)?.[1] ?? without
  return inside.trim() === '' ? '' : text
}

/** The text of a message, which is kept as HTML. */
export const plainText = (html: string): string => html.replace(/<(?:br|\/p|\/div|\/li)\b[^<>]*>/gi, ' ').replace(/<[a-z/!][^<>]*>/gi, '').replace(/&nbsp;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim()

/** `1970-01-02 04:30:00`, a length of time since the first second of 1970, as `1 day 4 hours 30 minutes`. */
export function lengthWords(text: string): string {
  const at = /^(\d{4})-(\d\d)-(\d\d) (\d\d):(\d\d):(\d\d)$/.exec(text.trim())
  if (!at) return text.trim()
  const seconds = Date.UTC(Number(at[1]), Number(at[2]) - 1, Number(at[3]), Number(at[4]), Number(at[5]), Number(at[6])) / 1000
  const units = [[86_400, 'day'], [3_600, 'hour'], [60, 'minute'], [1, 'second']] as const
  let left = seconds
  return units.flatMap(([size, name]) => {
    const n = Math.floor(left / size)
    left -= n * size
    return n > 0 ? [`${n} ${name}${n === 1 ? '' : 's'}`] : []
  }).join(' ')
}

/** What a rule sets, from an encoded query of fields and values: `u_state=2^u_checked=true^EQ`. */
export function sets(x: NowRecords, table: string, template: string): string[] {
  return template.split('^').flatMap(part => {
    const at = /^([a-z][\w.]*)(?:=|SAMEAS|DYNAMIC)([^]*)$/.exec(part)
    if (!at) return []
    return [part.includes('SAMEAS') ? `${x.field(table, at[1]!)} becomes the same as ${x.field(table, at[2]!)}` : `${x.field(table, at[1]!)} is set to ${x.set(table, at[1]!, at[2]!)}`]
  })
}
