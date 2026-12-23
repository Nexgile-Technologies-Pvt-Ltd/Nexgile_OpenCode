/**
 * The rules in the configuration of a platform that is exported beside its code (CIX-7): Salesforce's metadata files
 * and the `.xml` files that abapGit writes for SAP. Half of what such a system does is in them.
 *
 * - **A rule is a symbol with a text**: a validation rule with its formula and message, a decision of a flow with its
 *   conditions, a field with its formula or its values, who may do what with an object. The text is written as people
 *   say it (`Amount__c > 10000`), not as the file spells it (`GreaterThan`, `10000.0`).
 * - **The words of a file are what stands in its elements.** The names of the elements (`fullName`, `DD04V`) are the same in
 *   every file and say nothing of this one, so `metadataWords` takes them out; what a reader is shown keeps them.
 * - **Files without a rule** (page layouts, translations, the descriptions beside each class) are left out by their name:
 *   `isMetadataWithoutRules`.
 *
 * A file is known by its content (`metadataPlatform`), because other programs use the same endings.
 *
 * Browser-safe and free of Node imports.
 */
import { fileTypeOf } from './file-types.ts'
import { fileExtension, type CodeSymbol, type SymbolKind } from './symbols.ts'
import { childOf, childrenOf, readXml, textOf, withoutEntities, type XmlElement } from './xml-elements.ts'

const NAME_CHARS = 120
/** Longest text of a rule. A message of a validation rule has at most 255 characters. */
const RULE_CHARS = 500
/** Longest part of it: a formula can have thousands of characters, and its message has to fit behind it. */
const PART_CHARS = 240
/** Values of a picklist, or conditions, named in one text. */
const PARTS_MAX = 40

// ── which files ─────────────────────────────────────────────────────────────

/** The types of Salesforce's metadata whose files hold rules, by their ending: `X.flow-meta.xml`, in the older format `X.flow`. */
const WITH_RULES: ReadonlySet<string> = new Set([
  // objects, their fields and what is checked when a record is saved
  'object', 'field', 'validationrule', 'recordtype', 'businessprocess', 'sharingreason', 'globalvalueset', 'standardvalueset',
  // what happens by itself, and who has to approve
  'flow', 'workflow', 'approvalprocess', 'assignmentrules', 'autoresponserules', 'escalationrules', 'entitlementprocess', 'milestonetype',
  'duplicaterule', 'matchingrule', 'decisiontable', 'decisionmatrixdefinition', 'expressionsetdefinition', 'oip', 'os', 'rpt',
  // who may see and do what
  'permissionset', 'permissionsetgroup', 'mutingpermissionset', 'profile', 'custompermission', 'sharingrules', 'restrictionrule', 'territory2rule',
  // values and messages that the code reads
  'md', 'labels',
])
/** What the older format has without a rule; its other endings are no types of the index, or of other programs too. */
const OLDER_WITHOUT_RULES: ReadonlySet<string> = new Set([
  'layout', 'flexipage', 'quickaction', 'objecttranslation', 'globalvaluesettranslation', 'standardvaluesettranslation',
  'email', 'queue', 'namedcredential', 'externalcredential', 'pathassistant',
])

const META_ENDING = '-meta.xml'

/**
 * Whether the name of a file says that it is of Salesforce's metadata and holds no rule: a page layout, a translation, a
 * report, or the few lines beside each class and page (`OrderService.cls-meta.xml`). `base` is the name in lower case.
 */
export function isMetadataWithoutRules(base: string): boolean {
  const type = base.endsWith(META_ENDING) ? base.slice(0, -META_ENDING.length) : base
  const ending = type.slice(type.lastIndexOf('.') + 1)
  return type === base ? OLDER_WITHOUT_RULES.has(ending) : ending !== type && !WITH_RULES.has(ending)
}

export type MetadataPlatform = 'salesforce' | 'abapgit'

/** The languages of the table of file types that a metadata file can have there: the older format calls a record `Limit.Express.md`. */
const LANGUAGES: ReadonlySet<string | undefined> = new Set(['XML', 'Salesforce metadata', 'Markdown'])

/** Whose configuration the file at `relPath` is; undefined for every other file. */
export const metadataPlatform = (relPath: string, lines: readonly (string | null)[]): MetadataPlatform | undefined =>
  LANGUAGES.has(fileTypeOf('', fileExtension(relPath))?.language) ? platformOf(lines) : undefined

/** The same by the first lines alone. */
export function platformOf(lines: readonly (string | null)[]): MetadataPlatform | undefined {
  const first = lines[0]?.replace(/^\uFEFF/, '').trimStart() ?? ''
  if (!first.startsWith('<')) return undefined
  const head = lines.slice(0, 12).join('\n').slice(0, 4_000)
  if (/<abapGit[\s>]/.test(head)) return 'abapgit'
  return /<[A-Z]\w{1,60}\s[^<>]*soap\.sforce\.com\/2006\/04\/metadata/.test(head) ? 'salesforce' : undefined
}

// ── the words ───────────────────────────────────────────────────────────────

/** Where the designer of a flow drew a step: a line of its own, twice for each. */
const PLACE_RE = /^\s*<location[XY]>[^<]*<\/location[XY]>\s*$/

/** A metadata file as it is shown: without the lines that only say where something is drawn. */
export const readableMetadata = (lines: readonly string[]): (string | null)[] => lines.map(line => (PLACE_RE.test(line) ? null : line))

/** The lines of a metadata file with nothing but what stands in its elements. */
export function metadataWords(lines: readonly (string | null)[]): string[] {
  return withoutTags(lines.map(line => line ?? '').join('\n')).split('\n').map(withoutEntities)
}

function withoutTags(text: string): string {
  // a tag can go over several lines (Prettier writes them so), and every line stays where it is
  return text.replace(/<(?:!--|!\[CDATA\[|[/?]?[\p{L}_][^<>]*>)/gu, tag => tag.replace(/[^\n]+/g, ' ')).replace(/-->|\]\]>/g, '   ')
}

// ── the rules ───────────────────────────────────────────────────────────────

const short = (text: string, max = PART_CHARS): string => {
  const line = text.replace(/\s+/g, ' ').trim()
  return line.length <= max ? line : `${line.slice(0, max - 1).replace(/[\ud800-\udbff]$/, '')}…`
}
const quoted = (text: string): string => (text ? `"${short(text, 260)}"` : '')
const joined = (parts: readonly string[], by: string): string => {
  const said = parts.filter(Boolean)
  return said.length > PARTS_MAX ? `${said.slice(0, PARTS_MAX).join(by)}${by}and ${said.length - PARTS_MAX} more` : said.join(by)
}

class Rules {
  readonly out: CodeSymbol[] = []

  add(kind: SymbolKind, name: string, at: XmlElement, text: string, of?: string): void {
    if (!name.trim()) return
    const said = short(text, RULE_CHARS)
    this.out.push({
      name: short(name, NAME_CHARS), kind, line: at.line,
      ...(of ? { of: short(of, NAME_CHARS) } : {}),
      ...(said ? { text: said } : {}),
    })
  }
}

/** How Salesforce and its flows spell a comparison. */
const OPERATORS: Record<string, string> = {
  equals: '=', equalto: '=', notequal: '!=', notequalto: '!=', greaterthan: '>', greaterorequal: '>=', greaterthanorequalto: '>=',
  lessthan: '<', lessorequal: '<=', lessthanorequalto: '<=', equal: '=',
}
const operatorOf = (name: string): string => OPERATORS[name.toLowerCase()] ?? name.replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase()
/** A number as people write it: Salesforce writes `10000.0`. */
const plainNumber = (text: string): string => (/^-?\d+\.\d+$/.test(text) ? text.replace(/\.?0+$/, '') : text)

/** The value of a flow's condition or assignment: a constant, or what it refers to. */
function flowValue(of: XmlElement | undefined): string {
  const value = of?.children[0]
  if (!value) return short(of?.text ?? '')
  return value.name === 'stringValue' ? `'${short(value.text, 120)}'` : plainNumber(short(value.text, 120))
}

/** What a flow asks of a value with yes or no: the words for yes, then for no. */
const ASKED: Record<string, readonly [string, string]> = {
  isnull: ['is empty', 'is not empty'], isblank: ['is empty', 'is not empty'], isempty: ['is empty', 'is not empty'],
  ischanged: ['changed', 'did not change'], wasset: ['is set', 'is not set'], waschanged: ['changed', 'did not change'],
  wasvisited: ['was run', 'was not run'], haserror: ['has an error', 'has no error'], wasselected: ['was chosen', 'was not chosen'],
}

/** One condition of a flow: `Amount__c > 10000`, `Approver__c is empty`. */
function flowCondition(field: string, operator: string, value: string): string {
  const asked = ASKED[operator.toLowerCase()]
  return asked ? `${field} ${asked[value === 'false' ? 1 : 0]}` : `${field} ${operatorOf(operator)} ${value}`.trim()
}

/** Conditions put together as their logic says: `and`, `or`, or `1 AND (2 OR 3)`. */
function byLogic(conditions: readonly string[], logic: string): string {
  if (conditions.length < 2) return conditions[0] ?? ''
  if (/\d/.test(logic)) return logic.replace(/\d+/g, n => conditions[Number(n) - 1] ?? n).replace(/\b(?:AND|OR|NOT)\b/g, word => word.toLowerCase())
  return joined(conditions, /^or$/i.test(logic) ? ' or ' : ' and ')
}

/** `Amount__c > 10000`, of the conditions and filters of a flow. */
function flowConditions(of: XmlElement, name: 'conditions' | 'filters'): string {
  const conditions = childrenOf(of, name).map(c => {
    const field = textOf(c, 'leftValueReference') || textOf(c, 'field')
    return flowCondition(field, textOf(c, 'operator'), flowValue(childOf(c, 'rightValue') ?? childOf(c, 'value')))
  })
  return byLogic(conditions, textOf(of, 'conditionLogic') || textOf(of, 'filterLogic'))
}

/** The same of every other rule, by the elements that hold its conditions; a formula where it has one. */
function criteria(of: XmlElement | undefined, items = 'criteriaItems'): string {
  if (!of) return ''
  const conditions = childrenOf(of, items).map(c => {
    const value = textOf(c, 'value') || textOf(c, 'valueField')
    return `${textOf(c, 'field')} ${operatorOf(textOf(c, 'operation'))} ${value === '' ? 'nothing' : plainNumber(short(value))}`.trim()
  })
  return short(textOf(of, 'formula')) || byLogic(conditions, textOf(of, 'booleanFilter'))
}

/** What a file tells of itself by where it is. */
interface MetadataFile {
  /** Its name without the ending: `Order__c`, `Order__c.Big_Orders`. */
  name: string
  /** The object whose folder it is in. */
  object: string
}

function fileOf(relPath: string): MetadataFile {
  const base = relPath.slice(relPath.lastIndexOf('/') + 1)
  let name = base.replace(/-meta\.xml$/i, '').replace(/\.[^.]*$/, '')
  try {
    // Salesforce writes `Sales %26 Service.profile`
    name = decodeURIComponent(name)
  } catch {
    // a name with a per cent sign of its own
  }
  return { name, object: /(?:^|\/)objects\/([^/]+)\//i.exec(relPath)?.[1] ?? '' }
}

const isOff = (of: XmlElement): boolean => textOf(of, 'active') === 'false'
const offNote = (of: XmlElement): string => (isOff(of) ? ' (not active)' : '')

function readValidationRule(rules: Rules, at: XmlElement, object: string, name: string): void {
  const text = joined([short(textOf(at, 'errorConditionFormula')), quoted(textOf(at, 'errorMessage'))], ' → ')
  rules.add('rule', textOf(at, 'fullName') || name, at, `${text}${offNote(at)}`, object)
}

/** The labels of the values of a picklist: those in use, the preset one named. */
function picklistValues(values: readonly XmlElement[]): string {
  return joined(
    values
      .filter(v => textOf(v, 'isActive') !== 'false')
      .map(v => {
        const [name, label] = [textOf(v, 'fullName') || textOf(v, 'valueName'), textOf(v, 'label')]
        return `${label && label !== name ? `${label} (${name})` : name}${textOf(v, 'default') === 'true' ? ' (preset)' : ''}`
      }),
    ', ',
  )
}

function readField(rules: Rules, at: XmlElement, object: string, name: string): void {
  const filter = childOf(at, 'lookupFilter')
  const set = childOf(at, 'valueSet')
  const values = picklistValues([...childrenOf(childOf(set, 'valueSetDefinition'), 'value'), ...childrenOf(childOf(at, 'picklist'), 'picklistValues')])
  const summary = textOf(at, 'summaryOperation')
  const said = [
    textOf(at, 'formula') && `= ${short(textOf(at, 'formula'))}`,
    summary && `= ${summary} of ${textOf(at, 'summarizedField') || textOf(at, 'summaryForeignKey')}`,
    values && `one of ${values}`,
    textOf(set, 'valueSetName') && `one of the values of ${textOf(set, 'valueSetName')}`,
    filter && `only where ${criteria(filter, 'filterItems')} ${quoted(textOf(filter, 'errorMessage'))}`.trim(),
    textOf(at, 'defaultValue') && !/^false$/i.test(textOf(at, 'defaultValue')) && `preset ${short(textOf(at, 'defaultValue'))}`,
    textOf(at, 'required') === 'true' && 'required',
    textOf(at, 'unique') === 'true' && 'unique',
  ].filter((part): part is string => typeof part === 'string' && part !== '')
  const label = textOf(at, 'label')
  rules.add(said.length > 0 ? 'rule' : 'field', textOf(at, 'fullName') || name, at, joined([label, said.join('; ')], ': '), object)
}

function readRecordType(rules: Rules, at: XmlElement, object: string, name: string): void {
  const lists = childrenOf(at, 'picklistValues').map(p => `${textOf(p, 'picklist')}: ${picklistValues(childrenOf(p, 'values'))}`)
  rules.add('rule', textOf(at, 'fullName') || name, at, `${joined([textOf(at, 'label'), textOf(at, 'description'), ...lists.map(l => short(l))], '; ')}${offNote(at)}`, object)
}

function readObject(rules: Rules, root: XmlElement, file: MetadataFile): void {
  const object = file.object || file.name
  const sharing = textOf(root, 'sharingModel')
  rules.add('type', object, root, joined([textOf(root, 'label'), short(textOf(root, 'description')), sharing && `others see it: ${sharing}`], '; '))
  for (const at of root.children) {
    if (at.name === 'validationRules') readValidationRule(rules, at, object, '')
    else if (at.name === 'fields') readField(rules, at, object, '')
    else if (at.name === 'recordTypes') readRecordType(rules, at, object, '')
    else if (at.name === 'businessProcesses') rules.add('rule', textOf(at, 'fullName'), at, picklistValues(childrenOf(at, 'values')), object)
  }
}

const TRIGGERS: Record<string, string> = { RecordBeforeSave: 'before saving', RecordAfterSave: 'after saving', RecordBeforeDelete: 'before deleting', Scheduled: 'at set times', PlatformEvent: 'on an event of' }
const CHANGES: Record<string, string> = { Create: 'when created', Update: 'when changed', CreateAndUpdate: 'when created or changed', Delete: 'when deleted' }

/** Flows, and the processes of Process Builder, which are flows too. */
function readFlow(rules: Rules, root: XmlElement, file: MetadataFile): void {
  const flow = file.name
  const start = childOf(root, 'start')
  const status = textOf(root, 'status')
  const when = [TRIGGERS[textOf(start, 'triggerType')], textOf(start, 'object'), CHANGES[textOf(start, 'recordTriggerType')]].filter(Boolean).join(' ')
  const only = start ? short(textOf(start, 'filterFormula')) || flowConditions(start, 'filters') : ''
  rules.add('function', flow, root, `${joined([textOf(root, 'label'), short(textOf(root, 'description')), when, only && `only if ${only}`], '; ')}${status && status !== 'Active' ? ' (not active)' : ''}`)
  // what an outcome leads to, by the name that people gave it
  const steps = new Map(root.children.map(at => [textOf(at, 'name'), textOf(at, 'label') || textOf(at, 'name')]))
  const leadsTo = (connector: XmlElement | undefined): string => {
    const target = textOf(connector, 'targetReference')
    return target ? ` → ${short(steps.get(target) || target, 120)}` : ''
  }
  for (const at of root.children) {
    const name = textOf(at, 'label') || textOf(at, 'name')
    if (at.name === 'decisions') {
      const outcomes = childrenOf(at, 'rules').map(rule => {
        const label = textOf(rule, 'label')
        return `${label && label !== name ? `${short(label, 120)}: ` : ''}${short(flowConditions(rule, 'conditions'))}${leadsTo(childOf(rule, 'connector'))}`
      })
      const label = textOf(at, 'defaultConnectorLabel')
      const otherwise = `${label && !/^default outcome$/i.test(label) ? ` ${short(label, 120)}` : ''}${leadsTo(childOf(at, 'defaultConnector'))}`
      rules.add('rule', name, at, joined([...outcomes, otherwise && `otherwise${otherwise}`], '; '), flow)
    } else if (at.name === 'formulas') rules.add('rule', textOf(at, 'name'), at, `= ${short(textOf(at, 'expression'), RULE_CHARS)}`, flow)
    else if (at.name === 'constants') rules.add('rule', textOf(at, 'name'), at, `= ${flowValue(childOf(at, 'value'))}`, flow)
    else if (at.name === 'customErrors') rules.add('rule', name, at, joined(childrenOf(at, 'customErrorMessages').map(m => quoted(textOf(m, 'errorMessage'))), '; '), flow)
    else if (at.name === 'screens') readScreen(rules, at, flow)
  }
}

/** What a screen of a flow checks, and which of its fields show only for some. */
function readScreen(rules: Rules, screen: XmlElement, flow: string): void {
  for (const at of childrenOf(screen, 'fields')) {
    const [check, shown] = [childOf(at, 'validationRule'), childOf(at, 'visibilityRule')]
    if (check) rules.add('rule', textOf(at, 'name'), at, joined([short(textOf(check, 'formulaExpression')), quoted(textOf(check, 'errorMessage'))], ' → '), flow)
    else if (shown) rules.add('rule', textOf(at, 'name'), at, `shown only if ${short(flowConditions(shown, 'conditions'))}`, flow)
  }
}

function readWorkflow(rules: Rules, root: XmlElement, file: MetadataFile): void {
  for (const at of root.children) {
    const name = textOf(at, 'fullName')
    if (at.name === 'rules') {
      const actions = childrenOf(at, 'actions').map(a => textOf(a, 'name'))
      rules.add('rule', name, at, `${joined([criteria(at), joined(actions, ', ')], ' → ')}${offNote(at)}`, file.name)
    } else if (at.name === 'fieldUpdates') {
      const value = textOf(at, 'literalValue') || textOf(at, 'formula') || textOf(at, 'lookupValue') || operatorOf(textOf(at, 'operation'))
      rules.add('rule', name, at, `${textOf(at, 'field')} = ${short(value)}`, file.name)
    }
  }
}

function readApprovalProcess(rules: Rules, root: XmlElement, file: MetadataFile): void {
  const [object, ...rest] = file.name.split('.')
  const process = rest.join('.') || file.name
  const who = (step: XmlElement) => joined(childrenOf(childOf(step, 'assignedApprover'), 'approver').map(a => [textOf(a, 'type'), textOf(a, 'name')].filter(Boolean).join(' ')), ', ')
  const entry = criteria(childOf(root, 'entryCriteria'))
  rules.add('rule', process, root, `${joined([textOf(root, 'label'), short(textOf(root, 'description')), entry && `only if ${short(entry)}`], '; ')}${offNote(root)}`, rest.length > 0 ? object : undefined)
  for (const at of childrenOf(root, 'approvalStep')) {
    const only = criteria(childOf(at, 'entryCriteria'))
    const by = who(at)
    rules.add('rule', textOf(at, 'label') || textOf(at, 'name'), at, joined([only && `if ${short(only)}`, by && `approved by ${by}`, textOf(at, 'ifCriteriaNotMet') && `else ${operatorOf(textOf(at, 'ifCriteriaNotMet'))}`], '; '), process)
  }
}

/** The entries of assignment, escalation and auto-response rules: the first one whose conditions hold is taken. */
function readEntries(rules: Rules, root: XmlElement, file: MetadataFile): void {
  for (const rule of root.children) {
    childrenOf(rule, 'ruleEntry').forEach((at, i) => {
      const after = childrenOf(at, 'escalationAction').map(a => `after ${textOf(a, 'minutesToEscalation')} minutes${textOf(a, 'assignedTo') ? ` to ${textOf(a, 'assignedTo')}` : ''}`)
      const to = textOf(at, 'assignedTo')
      rules.add('rule', `${textOf(rule, 'fullName')} ${i + 1}`, at, `${joined([short(criteria(at)), to && `to ${[textOf(at, 'assignedToType'), to].filter(Boolean).join(' ')}`, ...after, textOf(at, 'template')], ' → ')}${offNote(rule)}`, file.name)
    })
  }
}

function readDuplicateRule(rules: Rules, root: XmlElement, file: MetadataFile): void {
  const [object, ...rest] = file.name.split('.')
  const text = joined([
    textOf(root, 'actionOnInsert') && `new: ${textOf(root, 'actionOnInsert')}`,
    textOf(root, 'actionOnUpdate') && `changed: ${textOf(root, 'actionOnUpdate')}`,
    joined(childrenOf(root, 'duplicateRuleMatchRules').map(m => textOf(m, 'matchingRule')), ', '),
    quoted(textOf(root, 'alertText')),
  ], '; ')
  rules.add('rule', textOf(root, 'masterLabel') || rest.join('.') || file.name, root, `${text}${textOf(root, 'isActive') === 'false' ? ' (not active)' : ''}`, rest.length > 0 ? object : undefined)
}

function readMatchingRules(rules: Rules, root: XmlElement, file: MetadataFile): void {
  for (const at of childrenOf(root, 'matchingRules')) {
    const items = childrenOf(at, 'matchingRuleItems').map(i => `${textOf(i, 'fieldName')} ${operatorOf(textOf(i, 'matchingMethod'))}`)
    rules.add('rule', textOf(at, 'label') || textOf(at, 'fullName'), at, byLogic(items, textOf(at, 'booleanFilter')), file.name)
  }
}

function readSharingRules(rules: Rules, root: XmlElement, file: MetadataFile): void {
  for (const at of root.children) {
    if (!/^sharing\w*Rules$/.test(at.name)) continue
    const people = (name: string): string => (childOf(at, name)?.children ?? []).map(c => [operatorOf(c.name), c.text].filter(Boolean).join(' ')).join(', ')
    const from = people('sharedFrom')
    rules.add('rule', textOf(at, 'label') || textOf(at, 'fullName'), at, joined([short(criteria(at)), from && `of ${from}`, `${textOf(at, 'accessLevel')} for ${people('sharedTo')}`], '; '), file.name)
  }
}

const RIGHTS = [['allowCreate', 'create'], ['allowRead', 'read'], ['allowEdit', 'edit'], ['allowDelete', 'delete'], ['viewAllRecords', 'read all records'], ['modifyAllRecords', 'change all records']] as const

/** Profiles and permission sets: what they allow on each object, and the rights of the platform and of the team's own. */
function readRights(rules: Rules, root: XmlElement, file: MetadataFile): void {
  const name = textOf(root, 'label') || file.name
  const enabled = (element: string) => joined(childrenOf(root, element).filter(p => textOf(p, 'enabled') === 'true').map(p => textOf(p, 'name')), ', ')
  const [own, system] = [enabled('customPermissions'), enabled('userPermissions')]
  rules.add('rule', name, root, joined([short(textOf(root, 'description')), own && `may ${short(own)}`, system && `may ${short(system)}`], '; '))
  for (const at of childrenOf(root, 'objectPermissions')) {
    const may = RIGHTS.filter(([element]) => textOf(at, element) === 'true').map(([, word]) => word)
    // not the object's bare name: a question that names the object is about the object first
    if (textOf(at, 'object')) rules.add('rule', `rights on ${textOf(at, 'object')}`, at, may.length > 0 ? `may ${may.join(', ')}` : 'may nothing', name)
  }
}

/** A record of custom metadata: the values an administrator sets instead of having them in the code. */
function readRecord(rules: Rules, root: XmlElement, file: MetadataFile): void {
  const values = childrenOf(root, 'values').filter(v => textOf(v, 'value')).map(v => `${textOf(v, 'field')} = ${plainNumber(short(textOf(v, 'value'), 120))}`)
  rules.add('setting', file.name, root, joined([textOf(root, 'label'), joined(values, '; ')], ': '))
}

const SALESFORCE: Record<string, (rules: Rules, root: XmlElement, file: MetadataFile) => void> = {
  ValidationRule: (rules, root, file) => readValidationRule(rules, root, file.object, file.name),
  CustomField: (rules, root, file) => readField(rules, root, file.object, file.name),
  CustomObject: readObject,
  RecordType: (rules, root, file) => readRecordType(rules, root, file.object, file.name),
  BusinessProcess: (rules, root, file) => rules.add('rule', textOf(root, 'fullName') || file.name, root, picklistValues(childrenOf(root, 'values')), file.object),
  GlobalValueSet: (rules, root, file) => rules.add('rule', file.name, root, joined([textOf(root, 'masterLabel'), picklistValues(childrenOf(root, 'customValue'))], ': ')),
  StandardValueSet: (rules, root, file) => rules.add('rule', file.name, root, picklistValues(childrenOf(root, 'standardValue'))),
  Flow: readFlow,
  Workflow: readWorkflow,
  ApprovalProcess: readApprovalProcess,
  AssignmentRules: readEntries,
  AutoResponseRules: readEntries,
  EscalationRules: readEntries,
  DuplicateRule: readDuplicateRule,
  MatchingRules: readMatchingRules,
  SharingRules: readSharingRules,
  RestrictionRule: (rules, root, file) =>
    rules.add('rule', textOf(root, 'masterLabel') || file.name, root, `${joined([short(textOf(root, 'description')), textOf(root, 'userCriteria') && `for ${short(textOf(root, 'userCriteria'))}`, textOf(root, 'recordFilter') && `only ${short(textOf(root, 'recordFilter'))}`], '; ')}${offNote(root)}`, textOf(root, 'targetEntity')),
  EntitlementProcess: (rules, root, file) => {
    for (const at of childrenOf(root, 'milestones')) {
      rules.add('rule', textOf(at, 'milestoneName'), at, joined([textOf(at, 'minutesToComplete') && `within ${textOf(at, 'minutesToComplete')} minutes`, short(textOf(at, 'milestoneCriteriaFormula')) || criteria(at, 'milestoneCriteriaFilterItems')], '; '), textOf(root, 'name') || file.name)
    }
  },
  PermissionSet: readRights,
  MutingPermissionSet: readRights,
  Profile: readRights,
  PermissionSetGroup: (rules, root, file) => rules.add('rule', textOf(root, 'label') || file.name, root, joined([short(textOf(root, 'description')), joined(childrenOf(root, 'permissionSets').map(p => p.text), ', ')], '; ')),
  CustomPermission: (rules, root, file) => rules.add('rule', file.name, root, joined([textOf(root, 'label'), textOf(root, 'description')], '; ')),
  CustomMetadata: readRecord,
  CustomLabels: (rules, root) => {
    for (const at of childrenOf(root, 'labels')) rules.add('text', textOf(at, 'fullName'), at, quoted(textOf(at, 'value')))
  },
}

// ── abapGit ─────────────────────────────────────────────────────────────────

/** The elements that hold what an object is called, in the words of its author, in the order they are looked for. */
const ABAP_TEXTS = ['DESCRIPT', 'DDTEXT', 'TTEXT', 'STEXT', 'CTEXT', 'AREAT', 'SHORT_TEXT', 'AS4TEXT', 'REPTEXT'] as const
const ABAP_KINDS: Record<string, SymbolKind> = { clas: 'class', intf: 'interface', prog: 'module', fugr: 'module', tran: 'function', msag: 'text', devc: 'package', enho: 'function' }

const allBelow = (of: XmlElement, name: string, out: XmlElement[] = []): XmlElement[] => {
  for (const child of of.children) {
    // a list is often called as its rows are: <T100><T100>…</T100></T100>
    if (child.name === name && !child.children.some(c => c.name === name)) out.push(child)
    else if (!/^(?:I18N_|LONGTEXTS)|_TEXTS$/.test(child.name)) allBelow(child, name, out)
  }
  return out
}

/**
 * An object of SAP as abapGit exports it: its name and text, and what it says besides: the fields of a table with the
 * table that checks them, the values of a domain, the messages of a message class, the texts of a program.
 */
function readAbapGit(rules: Rules, root: XmlElement, relPath: string): void {
  const base = relPath.slice(relPath.lastIndexOf('/') + 1)
  const parts = base.split('.')
  const type = parts.length > 2 ? parts[1]!.toLowerCase() : ''
  // `#acme#cl_order.clas.xml`; a package is called by its folder
  const name = (type === 'devc' ? relPath.split('/').slice(-2, -1)[0] ?? '' : parts[0]!).replace(/#/g, '/').toUpperCase()
  const texts = allBelow(root, 'item').filter(i => textOf(i, 'ENTRY'))
  const title = texts.find(i => textOf(i, 'ID') === 'R')
  let text = title ? textOf(title, 'ENTRY') : ''
  for (const element of ABAP_TEXTS) text ||= allBelow(root, element).find(e => e.text)?.text ?? ''

  const values = [...allBelow(root, 'DD07V')].map(v => {
    const [low, high, means] = [textOf(v, 'DOMVALUE_L'), textOf(v, 'DOMVALUE_H'), textOf(v, 'DDTEXT')]
    return `${low || "''"}${high ? ` to ${high}` : ''}${means ? ` ${means}` : ''}`
  })
  const main = root.children[0] ?? root
  rules.add(values.length > 0 ? 'rule' : (ABAP_KINDS[type] ?? 'type'), name, main, joined([text, values.length > 0 ? `one of ${joined(values, ', ')}` : ''], ': '))

  for (const at of allBelow(root, 'DD03P')) {
    const check = textOf(at, 'CHECKTABLE')
    const field = textOf(at, 'FIELDNAME')
    if (field && !field.startsWith('.')) rules.add('field', field, at, joined([textOf(at, 'DDTEXT'), check && check !== '*' ? `has to be in ${check}` : ''], '; '), name)
  }
  // `MESSAGE e001(zorder)`
  for (const at of allBelow(root, 'T100')) if (textOf(at, 'MSGNR')) rules.add('text', `${textOf(at, 'MSGNR')}(${name})`, at, quoted(textOf(at, 'TEXT')))
  for (const at of texts) if (at !== title && textOf(at, 'ID') === 'I') rules.add('text', `TEXT-${textOf(at, 'KEY')}`, at, quoted(textOf(at, 'ENTRY')), name)
  for (const at of allBelow(root, 'item')) if (textOf(at, 'FUNCNAME')) rules.add('function', textOf(at, 'FUNCNAME'), at, textOf(at, 'SHORT_TEXT'), name)
}

/** The rules in a metadata file of `platform`, in line order. */
export function metadataSymbols(relPath: string, lines: readonly (string | null)[], platform: MetadataPlatform): CodeSymbol[] {
  const root = readXml(lines.map(line => line ?? '').join('\n'))
  if (!root) return []
  const rules = new Rules()
  if (platform === 'abapgit') readAbapGit(rules, root, relPath)
  else {
    const file = fileOf(relPath)
    const read = SALESFORCE[root.name]
    if (read) read(rules, root, file)
    else rules.add('rule', textOf(root, 'label') || textOf(root, 'masterLabel') || textOf(root, 'name') || file.name, root, short(textOf(root, 'description')))
  }
  return rules.out.map((s, i) => [s, i] as const).sort((a, b) => a[0].line - b[0].line || a[1] - b[1]).map(([s]) => s)
}
