/**
 * A solution of Power Platform in words (DBR-9): the package (`.zip`) that an administrator exports. It holds:
 *
 * - `solution.xml`: the name of the solution, its version, its publisher with the prefix of what they made;
 * - `customizations.xml`: the tables with their columns, forms and views, and one `Workflow` for each automation;
 * - `Workflows/…`: what each of those does: a cloud flow in JSON (power-automate.ts), a business rule or an older workflow
 *   in XAML (power-xaml.ts).
 *
 * A column whose requirement is "Business required" is a rule. Forms, views, menus and texts in other languages are none.
 * What is known of the format is written down in docs/cloud/platform-exports.md. Browser-safe and free of Node imports.
 */
import { attributesOf, checkedXml, childOf, childrenOf, textOf, type XmlElement } from '../../xml-elements.ts'
import type { ObjectOrigin } from '../rules-text.ts'
import { partsOf } from '../packed.ts'
import { readCloudFlow } from './power-automate.ts'
import { readXaml } from './power-xaml.ts'
import { exportText, quotedName, unreadExport, type ExportObject } from './words.ts'

/** Files of a package that are opened. */
const PARTS_MAX = 3_000

/** The names of the tables and columns of a solution, and of the values of their choices. */
export interface PowerNames {
  table: (name: string) => string
  /** `Amount (cr1a2_amount)`. `table`: '' when it is not known. */
  column: (table: string, name: string) => string
  /** The label of a value of a choice; undefined when the solution has none. */
  value: (table: string, column: string, value: string) => string | undefined
}

/** The words of a solution's package; null for a package of something else, or for none. */
export function powerPlatformText(bytes: Uint8Array): string | null {
  let parts: Map<string, string>
  try {
    let opened = 0
    parts = partsOf(bytes, name => /^(?:solution\.xml|customizations\.xml|Workflows\/[^/]+\.(?:json|xaml))$/i.test(name.replace(/\\/g, '/')) && ++opened <= PARTS_MAX)
  } catch {
    // no package, or one that ends before it should
    return null
  }
  const part = (name: string): string | undefined => {
    const wanted = name.replace(/\\/g, '/').replace(/^\//, '').toLowerCase()
    for (const [own, text] of parts) if (own.replace(/\\/g, '/').toLowerCase() === wanted) return text.replace(/^\uFEFF/, '')
    return undefined
  }
  const manifest = part('solution.xml')
  const customizations = part('customizations.xml')
  if (manifest === undefined || !/<SolutionManifest[\s>]/.test(manifest)) return null
  const [solution, custom] = [checkedXml(manifest), checkedXml(customizations ?? '')]
  if ('problem' in solution) return unreadExport('Power Platform', solution.problem)
  if ('problem' in custom) return unreadExport('Power Platform', custom.problem)
  return new Solution(childOf(solution.root, 'SolutionManifest')!, custom.root, part, dayOf(bytes)).words()
}

/** The day on which the package was made, from what its first file says; null when it says none. */
function dayOf(bytes: Uint8Array): string | null {
  if (bytes.length < 30 || bytes[0] !== 0x50 || bytes[1] !== 0x4b) return null
  const date = bytes[12]! | (bytes[13]! << 8)
  const [year, month, day] = [1980 + (date >> 9), (date >> 5) & 15, date & 31]
  // the first day of 1980 is what a program writes that knows no day
  if (year === 1980 || month < 1 || month > 12 || day < 1) return null
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`
}

/** What Microsoft and its own products put before the names of their tables. */
const VENDOR_PREFIX_RE = /^(?:msdyn|msft|mspp|mscrm|msfp|adx|bot|ai|sharepoint)\w*?_/i

/** The kinds of automation, by the number of their category. */
const KINDS: Readonly<Record<string, string>> = { 0: 'Classic workflow', 1: 'Dialog', 2: 'Business rule', 3: 'Custom process', 4: 'Business process flow', 5: 'Cloud flow', 6: 'Desktop flow', 7: 'AI flow' }

/** The parts of a table that are only looks. */
const LOOKS: ReadonlyArray<readonly [string, string, string]> = [['FormXml', 'systemform', 'form'], ['SavedQueries', 'savedquery', 'view'], ['Visualizations', 'visualization', 'chart']]
/** What else can be in a solution: `true` for what can hold a rule that is not read here. */
const OTHERS: ReadonlyArray<readonly [string, string, boolean]> = [
  ['Roles', 'security role', true], ['FieldSecurityProfiles', 'column security profile', true], ['CanvasApps', 'canvas app', true], ['PluginAssemblies', 'plug-in (compiled)', true], ['SdkMessageProcessingSteps', 'plug-in step', true],
  ['ConvertRules', 'record creation rule', true], ['RoutingRules', 'routing rule', true], ['SLAs', 'service level', true], ['DuplicateRules', 'duplicate detection rule', true], ['EntityDataProviders', 'data provider', true], ['WebResources', 'web resource', true],
  ['AppModules', 'app', false], ['AppModuleSiteMaps', 'menu', false], ['SiteMap', 'menu', false], ['Dashboards', 'dashboard', false], ['Templates', 'template', false], ['connectionreferences', 'connection', false], ['EntityRelationships', 'relationship', false],
]

class Solution implements PowerNames {
  private readonly tables = new Map<string, { label: string; unmodified: boolean }>()
  private readonly columns = new Map<string, string>()
  private readonly choices = new Map<string, string>()
  /** The labels that columns of one name have, and those that a value of them has, whatever their table. */
  private readonly anywhere = new Map<string, Set<string>>()
  private readonly without = new Map<string, number>()
  private readonly unread = new Map<string, number>()

  constructor(
    private readonly manifest: XmlElement,
    private readonly root: XmlElement,
    private readonly part: (name: string) => string | undefined,
    private readonly day: string | null,
  ) {
    for (const { name, entity, label } of this.entities()) {
      this.tables.set(name.toLowerCase(), { label, unmodified: attributesOf(entity).get('unmodified') === '1' })
      for (const attribute of childrenOf(childOf(entity, 'attributes'), 'attribute')) {
        const column = columnName(attribute)
        const label = labelOf(attribute, 'displaynames', 'displayname')
        this.columns.set(`${name}.${column}`.toLowerCase(), label)
        this.keepAnywhere(column, label)
        this.keepChoices(name, column, childOf(attribute, 'optionset') ?? attribute)
      }
    }
    // a choice that several tables use is kept once, and its columns name it
    const shared = new Map(childrenOf(childOf(root, 'optionsets'), 'optionset').map(o => [(attributesOf(o).get('Name') ?? '').toLowerCase(), o] as const))
    for (const { name, entity } of this.entities()) {
      for (const attribute of childrenOf(childOf(entity, 'attributes'), 'attribute')) {
        const set = shared.get(textOf(attribute, 'OptionSetName').toLowerCase())
        if (set) this.keepChoices(name, columnName(attribute), set)
      }
    }
  }

  private entities(): Array<{ element: XmlElement; name: string; entity: XmlElement; label: string }> {
    return childrenOf(childOf(this.root, 'Entities'), 'Entity').flatMap(element => {
      const entity = childOf(element, 'EntityInfo', 'entity')
      const named = childOf(element, 'Name')
      const name = (entity && attributesOf(entity).get('Name')) || named?.text || ''
      if (!name) return []
      const label = (entity && labelOf(entity, 'LocalizedNames', 'LocalizedName')) || (named && attributesOf(named).get('LocalizedName')) || ''
      return [{ element, name, entity: entity ?? element, label }]
    })
  }

  private keepAnywhere(key: string, label: string): void {
    const labels = this.anywhere.get(key.toLowerCase())
    if (labels) labels.add(label)
    else this.anywhere.set(key.toLowerCase(), new Set([label]))
  }

  /** The label that all have who have this key; undefined when they differ, or nobody has it. */
  private oneOf(key: string): string | undefined {
    const labels = this.anywhere.get(key.toLowerCase())
    return labels?.size === 1 ? [...labels][0] : undefined
  }

  private keepChoices(table: string, column: string, set: XmlElement): void {
    for (const list of ['options', 'states', 'statuses']) {
      for (const option of childOf(set, list)?.children ?? []) {
        const label = labelOf(option, 'labels', 'label')
        const key = `${column}=${attributesOf(option).get('value') ?? ''}`
        if (!label) continue
        this.choices.set(`${table}.${key}`.toLowerCase(), label)
        this.keepAnywhere(key, label)
      }
    }
  }

  table(name: string): string {
    const label = this.tables.get(name.toLowerCase())?.label
    return !name || name === 'none' ? 'any table' : label && label.toLowerCase() !== name.toLowerCase() ? `${label} (${name.toLowerCase()})` : name.toLowerCase()
  }

  column(table: string, name: string): string {
    // a flow names a column without its table: it is that one when every table that has it calls it so
    const label = table ? this.columns.get(`${table}.${name}`.toLowerCase()) : this.oneOf(name)
    return label && label.toLowerCase() !== name.toLowerCase() ? `${label} (${name})` : name
  }

  value(table: string, column: string, value: string): string | undefined {
    return table ? this.choices.get(`${table}.${column}=${value}`.toLowerCase()) : this.oneOf(`${column}=${value}`)
  }

  /** Whether the platform delivers something of this name so, it was changed, or somebody made it. */
  private originOf(table: string, name = ''): ObjectOrigin {
    if ([table, name].some(n => n.includes('_') && !VENDOR_PREFIX_RE.test(n))) return 'custom'
    return this.tables.get(table.toLowerCase())?.unmodified ? 'standard' : 'configured'
  }

  words(): string {
    const { manifest } = this
    const managed = textOf(manifest, 'Managed') === '1'
    const label = labelOf(manifest, 'LocalizedNames', 'LocalizedName') || textOf(manifest, 'UniqueName')
    const objects = [...this.mandatory(), ...this.automations()]
    this.countOthers()
    const publisher = childOf(manifest, 'Publisher')
    const by = labelOf(publisher, 'LocalizedNames', 'LocalizedName') || textOf(publisher, 'UniqueName')
    const prefix = textOf(publisher, 'CustomizationPrefix')
    const notes = [
      `Version ${textOf(manifest, 'Version') || 'unknown'}, ${managed ? 'managed: it is installed as it is and not changed here' : 'unmanaged'}${by ? `; made by ${quotedName(by)}` : ''}${prefix ? `, whose tables and columns begin with ${prefix}_` : ''}.`,
      ...(this.without.size > 0 ? [`Also in it, without a rule: ${listed(this.without)}.`] : []),
      ...(this.unread.size > 0 ? [`Also in it, and not read here: ${listed(this.unread)}. What they do is seen in Power Platform only.`] : []),
    ]
    return exportText({ platform: 'Power Platform', what: `solution ${quotedName(label)}`, day: this.day, notes, objects })
  }

  /** The columns that must be filled in. */
  private mandatory(): ExportObject[] {
    return this.entities().flatMap(({ name, entity }) =>
      childrenOf(childOf(entity, 'attributes'), 'attribute').flatMap((attribute): ExportObject[] => {
        const column = columnName(attribute)
        // `systemrequired` is what the platform itself cannot do without: the id of a record, its owner
        if (textOf(attribute, 'RequiredLevel').toLowerCase() !== 'required') {
          this.count(this.without, 'column')
          return []
        }
        return [{
          what: 'Mandatory column',
          name: this.columns.get(`${name}.${column}`.toLowerCase()) || column,
          on: this.table(name),
          origin: this.originOf(name, column),
          type: 'attribute',
          id: `${name.toLowerCase()}.${column}`,
          note: labelOf(attribute, 'Descriptions', 'Description'),
          when: `a row of ${this.table(name)} is saved in an app`,
          then: `${this.column(name, column)} must be filled in`,
        }]
      }),
    )
  }

  private automations(): ExportObject[] {
    return childrenOf(childOf(this.root, 'Workflows'), 'Workflow').flatMap((workflow): ExportObject[] => {
      const own = attributesOf(workflow)
      const category = textOf(workflow, 'Category')
      const kind = KINDS[category] ?? 'Automation'
      const table = textOf(workflow, 'PrimaryEntity')
      const text = this.part(textOf(workflow, 'JsonFileName') || textOf(workflow, 'XamlFileName') || textOf(workflow, 'ClientData'))
      const base = {
        what: kind,
        name: own.get('Name') || labelOf(workflow, 'LocalizedNames', 'LocalizedName'),
        ...(table && table !== 'none' ? { on: this.table(table) } : {}),
        origin: 'custom' as const,
        type: 'workflow',
        id: (own.get('WorkflowId') ?? '').replace(/[{}]/g, '').toLowerCase(),
        note: own.get('Description') || labelOf(workflow, 'Descriptions', 'Description'),
        ...(textOf(workflow, 'StateCode') === '0' ? { off: 'inactive' } : {}),
      }
      const read = category === '5' ? readCloudFlow(text, this) : ['0', '2', '3'].includes(category) ? readXaml(text, { category, table, starts: startsOf(workflow, this, table) }, this) : null
      if (read) return [{ ...base, ...read }]
      this.count(this.unread, kind.toLowerCase())
      return []
    })
  }

  private count(of: Map<string, number>, name: string, n = 1): void {
    if (n > 0) of.set(name, (of.get(name) ?? 0) + n)
  }

  private countOthers(): void {
    for (const { element } of this.entities()) {
      for (const [list, item, name] of LOOKS) this.count(this.without, name, countOf(childOf(element, list), item))
    }
    for (const [name, words, holdsRules] of OTHERS) {
      const list = childOf(this.root, name)
      this.count(holdsRules ? this.unread : this.without, words, name === 'SiteMap' ? Number(list !== undefined) : (list?.children.length ?? 0))
    }
    // the languages beside the first one
    this.count(this.without, 'language', Math.max(0, (childOf(this.root, 'Languages')?.children.length ?? 0) - 1))
  }
}

const listed = (counts: ReadonlyMap<string, number>): string => [...counts].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1)).map(([name, n]) => `${name} (${n})`).join(', ')
/** The elements called `name` anywhere in `of`. */
const countOf = (of: XmlElement | undefined, name: string): number => (of?.children ?? []).reduce((n, c) => n + (c.name === name ? 1 : countOf(c, name)), 0)
const columnName = (attribute: XmlElement): string => (textOf(attribute, 'LogicalName') || textOf(attribute, 'Name') || attributesOf(attribute).get('PhysicalName') || '').toLowerCase()

/** The label of `of` in English, or in the first language it has one in. */
export function labelOf(of: XmlElement | undefined, list: string, item: string): string {
  const labels = childrenOf(childOf(of, list), item).map(attributesOf)
  return (labels.find(l => l.get('languagecode') === '1033') ?? labels[0])?.get('description') ?? ''
}

/** When an older workflow or a business rule starts, by the ticks it has. */
function startsOf(workflow: XmlElement, names: PowerNames, table: string): string {
  const row = `a row of ${names.table(table)}`
  if (textOf(workflow, 'Category') === '2') return `${row} is ${textOf(workflow, 'ProcessTriggerScope') === '1' || textOf(workflow, 'Scope') === '4' ? 'filled in on a form or saved' : 'filled in on a form'}`
  if (textOf(workflow, 'Category') === '3') return 'a program, a flow or a button starts it'
  const watched = textOf(workflow, 'TriggerOnUpdateAttributeList').split(',').map(c => c.trim()).filter(Boolean)
  const starts = [
    ...(textOf(workflow, 'TriggerOnCreate') === '1' ? [`${row} is created`] : []),
    ...(watched.length > 0 ? [`${watched.slice(0, 20).map(c => names.column(table, c)).join(', ')} of ${row} ${watched.length > 1 ? 'change' : 'changes'}`] : []),
    ...(textOf(workflow, 'TriggerOnDelete') === '1' ? [`${row} is deleted`] : []),
    ...(textOf(workflow, 'OnDemand') === '1' ? ['somebody starts it by hand'] : []),
  ]
  return starts.join(', or ') || 'another workflow starts it'
}
