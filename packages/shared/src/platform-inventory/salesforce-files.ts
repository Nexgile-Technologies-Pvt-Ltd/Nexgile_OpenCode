/**
 * Which component of Salesforce a file belongs to, by its path (IMP-9): in the project format of Salesforce's command line
 * (`force-app/main/default/flows/X.flow-meta.xml`) and in the older one (`src/flows/X.flow`). A component is what Salesforce
 * calls one: a class with the few lines beside it, a page's folder with all its files, a field.
 *
 * Browser-safe and free of Node imports.
 */
import { isMetadataWithoutRules } from '../codebase-index/metadata-symbols.ts'

export interface PlacedFile {
  type: string
  name: string
  /** The folder that holds the component: two of the same name in two packages are two. */
  folder: string
  /** `main`: the component is there because of this file. `part`: it belongs to one, if there is one. */
  role: 'main' | 'part'
  /** `yes`: what it holds is read. `check`: also whether it is what its name says. `no`: its name is enough. */
  read: 'yes' | 'check' | 'no'
}

/** Ending in small letters: Salesforce's name of the type, and the folder the older format keeps it in. */
const TYPES: Readonly<Record<string, readonly [type: string, folder: string]>> = {
  object: ['CustomObject', 'objects'], field: ['CustomField', 'objects'], validationrule: ['ValidationRule', 'objects'], recordtype: ['RecordType', 'objects'],
  businessprocess: ['BusinessProcess', 'objects'], sharingreason: ['SharingReason', 'objects'], listview: ['ListView', 'objects'], weblink: ['WebLink', 'objects'],
  compactlayout: ['CompactLayout', 'objects'], fieldset: ['FieldSet', 'objects'], index: ['Index', 'objects'],
  globalvalueset: ['GlobalValueSet', 'globalValueSets'], standardvalueset: ['StandardValueSet', 'standardValueSets'],
  flow: ['Flow', 'flows'], flowdefinition: ['FlowDefinition', 'flowDefinitions'], workflow: ['Workflow', 'workflows'], approvalprocess: ['ApprovalProcess', 'approvalProcesses'],
  assignmentrules: ['AssignmentRules', 'assignmentRules'], autoresponserules: ['AutoResponseRules', 'autoResponseRules'], escalationrules: ['EscalationRules', 'escalationRules'],
  duplicaterule: ['DuplicateRule', 'duplicateRules'], matchingrule: ['MatchingRules', 'matchingRules'], entitlementprocess: ['EntitlementProcess', 'entitlementProcesses'],
  permissionset: ['PermissionSet', 'permissionsets'], permissionsetgroup: ['PermissionSetGroup', 'permissionsetgroups'], mutingpermissionset: ['MutingPermissionSet', 'mutingpermissionsets'],
  profile: ['Profile', 'profiles'], custompermission: ['CustomPermission', 'customPermissions'], sharingrules: ['SharingRules', 'sharingRules'], restrictionrule: ['RestrictionRule', 'restrictionRules'],
  role: ['Role', 'roles'], group: ['Group', 'groups'], queue: ['Queue', 'queues'],
  md: ['CustomMetadata', 'customMetadata'], labels: ['CustomLabels', 'labels'], layout: ['Layout', 'layouts'], flexipage: ['FlexiPage', 'flexipages'], quickaction: ['QuickAction', 'quickActions'],
  tab: ['CustomTab', 'tabs'], app: ['CustomApplication', 'applications'], report: ['Report', 'reports'], reporttype: ['ReportType', 'reportTypes'], dashboard: ['Dashboard', 'dashboards'],
  email: ['EmailTemplate', 'email'], translation: ['Translations', 'translations'], objecttranslation: ['CustomObjectTranslation', 'objectTranslations'], fieldtranslation: ['CustomFieldTranslation', 'objectTranslations'],
  globalvaluesettranslation: ['GlobalValueSetTranslation', 'globalValueSetTranslations'], standardvaluesettranslation: ['StandardValueSetTranslation', 'standardValueSetTranslations'],
  resource: ['StaticResource', 'staticresources'], namedcredential: ['NamedCredential', 'namedCredentials'], externalcredential: ['ExternalCredential', 'externalCredentials'],
  remotesite: ['RemoteSiteSetting', 'remoteSiteSettings'], csptrustedsite: ['CspTrustedSite', 'cspTrustedSites'], connectedapp: ['ConnectedApp', 'connectedApps'], settings: ['Settings', 'settings'],
  site: ['CustomSite', 'sites'], network: ['Network', 'networks'], installedpackage: ['InstalledPackage', 'installedPackages'], pathassistant: ['PathAssistant', 'pathAssistants'],
  cls: ['ApexClass', 'classes'], trigger: ['ApexTrigger', 'triggers'], page: ['ApexPage', 'pages'], component: ['ApexComponent', 'components'],
}
const CODE: ReadonlySet<string> = new Set(['cls', 'trigger', 'page', 'component'])
const META = '-meta.xml'
/** The files that make an Aura bundle one. */
const AURA_RE = /\.(?:cmp|app|evt|intf|tokens|design)$/i

/** Names are written with `%26` for `&` in the older format. */
const plain = (name: string): string => {
  try {
    return decodeURIComponent(name)
  } catch {
    return name
  }
}

/** The part of the path before and at `folder`, and what follows it; null when there is no such folder. */
function below(parts: readonly string[], folder: string): { folder: string; rest: readonly string[] } | null {
  const at = parts.lastIndexOf(folder, parts.length - 2)
  return at < 0 ? null : { folder: parts.slice(0, at + 1).join('/'), rest: parts.slice(at + 1) }
}

function bundle(parts: readonly string[]): PlacedFile | null {
  for (const [name, type] of [['lwc', 'LightningComponentBundle'], ['aura', 'AuraDefinitionBundle']] as const) {
    const at = parts.indexOf(name)
    if (at < 0 || parts.length < at + 3) continue
    const file = parts.at(-1)!
    const isMeta = file.endsWith(META)
    const main = type === 'LightningComponentBundle' ? isMeta : AURA_RE.test(isMeta ? file.slice(0, -META.length) : file)
    const text = isMeta || /\.(?:js|ts|html|cmp|app|evt|intf|css)$/i.test(file)
    const isTest = parts.slice(at + 2, -1).includes('__tests__')
    return { type, name: parts[at + 1]!, folder: parts.slice(0, at + 1).join('/'), role: main ? 'main' : 'part', read: text && !isTest ? 'yes' : 'no' }
  }
  return null
}

/** What the file at `path` is of on Salesforce, as far as its path can say; null for any other file. */
export function salesforceFile(path: string): PlacedFile | null {
  const parts = path.split('/')
  const base = parts.at(-1)!
  const isMeta = base.toLowerCase().endsWith(META)
  const inBundle = bundle(parts)
  if (inBundle) return inBundle
  const own = isMeta ? base.slice(0, -META.length) : base
  const dot = own.lastIndexOf('.')
  const ending = own.slice(dot + 1).toLowerCase()
  const folder = parts.slice(0, -1).join('/')
  const known = dot > 0 && Object.hasOwn(TYPES, ending) ? TYPES[ending]! : null
  const name = plain(dot > 0 ? own.slice(0, dot) : own)

  const resource = below(parts, 'staticresources')
  if (resource && ending !== 'resource') {
    const [first, ...inside] = resource.rest
    return { type: 'StaticResource', name: plain(inside.length > 0 ? first! : name), folder: resource.folder, role: 'part', read: /\.js$/i.test(own) ? 'yes' : 'no' }
  }
  if (known && CODE.has(ending)) return { type: known[0], name, folder, role: isMeta ? 'part' : 'main', read: isMeta ? 'yes' : 'check' }
  if (isMeta) {
    // `logo.png-meta.xml`: a document with the type of its file
    const type = known ? known[0] : below(parts, 'documents') ? 'Document' : ending
    const object = below(parts, 'objects') ?? below(parts, 'objectTranslations')
    const read = isMetadataWithoutRules(base.toLowerCase()) ? 'no' : 'yes'
    return { type, name: object && object.rest.length > 2 ? `${plain(object.rest[0]!)}.${name}` : name, folder, role: 'main', read }
  }
  if (!known || !parts.slice(0, -1).includes(known[1])) return null
  // the older format, whose endings are used by other programs too
  return { type: known[0], name, folder, role: 'main', read: 'check' }
}

/** The suffixes of what somebody added: an object, a field, a record of settings, an event. */
const ADDED_RE = /__(?:c|mdt|e|b|x|kav|hd|chn|pc|r|xo|share|history|feed|changeevent)$/i
/** `vendor__Name`; in `Order__c-Order Layout` and `Order__c_Record_Page` an object of the team stands in front. */
const PACKAGE_RE = /^[a-z][a-z0-9]*(?:_[a-z0-9]+)*__(?!(?:c|mdt|e|b|x|kav)(?![a-z0-9]))[a-z]/i
/** Types that Salesforce brings itself when their name has no such suffix. */
const COMES_WITH: ReadonlySet<string> = new Set(['CustomObject', 'CustomField', 'StandardValueSet', 'StandardValueSetTranslation'])

/** Whose a component is by its name: `package` for `vendor__Name__c`. */
export function salesforceOwner({ type, name }: Pick<PlacedFile, 'type' | 'name'>): 'salesforce' | 'package' | 'team' {
  const own = name.slice(name.lastIndexOf('.') + 1)
  const added = ADDED_RE.test(own)
  if (type === 'InstalledPackage') return 'package'
  const stem = added ? own.replace(ADDED_RE, '') : own
  if (PACKAGE_RE.test(stem) && !stem.startsWith('standard__')) return 'package'
  if (own.startsWith('standard__') || own.startsWith('standard-')) return 'salesforce'
  return !added && COMES_WITH.has(type) ? 'salesforce' : 'team'
}
