/**
 * A condition of ServiceNow in words. The platform keeps what people set in its condition builder as an encoded query,
 * `u_amount>10000^u_approverISEMPTY^EQ`: field, operator and value without a sign between them, `^` for "and", `^OR` for "or"
 * with the condition right before it, and `^NQ` for "or" with everything before it (ServiceNow's documentation, "Encoded
 * query strings"). Browser-safe and free of Node imports.
 */

/** What the export says about the fields of a table. */
export interface FieldNames {
  /** `Amount (u_amount)`; the name alone when the export has no label. */
  field: (table: string, name: string) => string
  /** The label of a value of a choice list; undefined when the export has none. */
  value: (table: string, field: string, value: string) => string | undefined
  /** The record with this id: its name between quotation marks, `a named person`, or its id when the export has no more. */
  record: (id: string) => string
}

/** The operators, the longer ones first: `ISNOTEMPTY` is no `IS…`, `>=` no `>`. `none`: nothing is compared. */
const OPERATORS: ReadonlyArray<readonly [string, string, 'none' | 'list' | 'range' | 'field' | 'value']> = [
  ['VALCHANGES', 'changes', 'none'],
  ['CHANGESFROM', 'changes from', 'value'],
  ['CHANGESTO', 'changes to', 'value'],
  ['ISNOTEMPTY', 'is not empty', 'none'],
  ['ISEMPTY', 'is empty', 'none'],
  ['EMPTYSTRING', 'is an empty text', 'none'],
  ['ANYTHING', 'is anything', 'none'],
  ['DOES NOT CONTAIN', 'does not contain', 'value'],
  ['NOT LIKE', 'does not contain', 'value'],
  ['NOTLIKE', 'does not contain', 'value'],
  ['STARTSWITH', 'starts with', 'value'],
  ['ENDSWITH', 'ends with', 'value'],
  ['CONTAINS', 'contains', 'value'],
  ['LIKE', 'contains', 'value'],
  ['INSTANCEOF', 'is a', 'value'],
  ['NOT IN', 'is none of', 'list'],
  ['NOTIN', 'is none of', 'list'],
  ['NSAMEAS', 'is not the same as', 'field'],
  ['SAMEAS', 'is the same as', 'field'],
  ['GT_OR_EQUALS_FIELD', '>=', 'field'],
  ['LT_OR_EQUALS_FIELD', '<=', 'field'],
  ['GT_FIELD', '>', 'field'],
  ['LT_FIELD', '<', 'field'],
  ['BETWEEN', 'is between', 'range'],
  ['DYNAMIC', 'is', 'value'],
  ['NOTON', 'is not on', 'range'],
  ['ON', 'is on', 'range'],
  ['IN', 'is one of', 'list'],
  ['!=', '!=', 'value'],
  ['>=', '>=', 'value'],
  ['<=', '<=', 'value'],
  ['=', '=', 'value'],
  ['>', '>', 'value'],
  ['<', '<', 'value'],
]

/** A field by its name, `caller_id.vip`, a variable of the catalog by its id, or a value of a flow between two pairs of braces, `{{trigger.current.u_amount}}`. */
const FIELD_RE = /^(?:\{\{([^{}]+)\}\}|(IO:[0-9a-f]{32}|[a-z_][a-z0-9_]*(?:\.[a-z0-9_]+)*))/
/** Fields that say who: what is compared with them is a person's name. */
const WHO_RE = /(?:^|[._])(?:sys_created_by|sys_updated_by|user_name|first_name|last_name|email)$|(?:_by|_for|_to|caller(?:_id)?|user|person|manager|approver|owner|requester)\.name$/i
/** The dynamic filter that every instance has under this id: the person at work. */
const ME = '90d1921e5f510100a9ad2572f2b477fe'
export const SYS_ID_RE = /^[0-9a-f]{32}$/
/** Values named of a list. */
const LISTED = 30

/** The condition `query` on the records of `table`, or '' when it asks for nothing. */
export function conditionWords(query: string, table: string, names: FieldNames): string {
  const groups = query
    .split('^NQ')
    .map(group => ands(group, table, names))
    .filter(Boolean)
  return groups.length > 1 ? groups.map(g => (g.includes(' and ') ? `(${g})` : g)).join(' or ') : (groups[0] ?? '')
}

function ands(group: string, table: string, names: FieldNames): string {
  const parts: string[][] = []
  for (const raw of group.split('^')) {
    // what a list is sorted and grouped by, and the mark at the end
    if (!raw.trim() || /^(?:EQ|ORDERBY|GROUPBY|RP|TRENDBY)/.test(raw)) continue
    const other = raw.startsWith('OR') && parts.length > 0
    const words = single(other ? raw.slice(2) : raw, table, names)
    if (other) parts[parts.length - 1]!.push(words)
    else parts.push([words])
  }
  return parts.map(p => (p.length > 1 && parts.length > 1 ? `(${p.join(' or ')})` : p.join(' or '))).join(' and ')
}

function single(raw: string, table: string, names: FieldNames): string {
  const at = FIELD_RE.exec(raw)
  const rest = at ? raw.slice(at[0].length) : ''
  const found = at && OPERATORS.find(([sign]) => rest.startsWith(sign))
  if (!at || !found) return raw
  const [sign, word, kind] = found
  // of a value of a flow the last part is the field, when the record it comes from is the one the flow starts with
  const [where, field] = at[1] === undefined ? [table, at[2]!] : /^(?:[\w ]+\.)?current\.[a-z0-9_]+$/i.test(at[1]) ? [table, at[1].slice(at[1].lastIndexOf('.') + 1)] : ['', at[1]]
  const name = names.field(where, field)
  if (kind === 'none') return `${name} ${word}`
  const text = rest.slice(sign.length)
  if (kind === 'field') return `${name} ${word} ${names.field(where, text)}`
  if (sign === 'DYNAMIC' && text === ME) return `${name} is the person at work`
  if (kind === 'range') {
    const [from = '', to, last] = text.split('@')
    // `Today@javascript:gs.beginningOfToday()@javascript:gs.endOfToday()`: a day by its name
    if (sign.endsWith('ON')) return `${name} ${word} ${from}`
    return `${name} ${word} ${value(from)} and ${value(last ?? to ?? '')}`
  }
  if (kind === 'list') {
    const values = text.split(',').filter(v => v.trim())
    return `${name} ${word} ${values.slice(0, LISTED).map(value).join(', ')}${values.length > LISTED ? ` and ${values.length - LISTED} more` : ''}`
  }
  if (text === '') return sign === '=' ? `${name} is empty` : sign === '!=' ? `${name} is not empty` : `${name} ${word}`
  return `${name} ${word} ${value(text)}`

  function value(text: string): string {
    const plain = text.trim()
    const pill = /^\{\{([^{}]+)\}\}$/.exec(plain)?.[1]
    if (pill) return pill
    if (SYS_ID_RE.test(plain)) return names.record(plain)
    if (WHO_RE.test(field) && !plain.startsWith('javascript:')) return 'a named person'
    const label = names.value(where, field, plain)
    return label !== undefined && label.toLowerCase() !== plain.toLowerCase() ? `${plain} ("${label}")` : /^-?[\d.]+$|^(?:true|false)$|^javascript:/.test(plain) ? plain : `"${plain}"`
  }
}
