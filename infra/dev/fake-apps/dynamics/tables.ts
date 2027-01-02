/**
 * The tables of the made-up Dynamics 365, with the columns that the company has added: every name that begins with `new_` is one of those.
 * Lengths, choices and what is needed are those of Microsoft: https://learn.microsoft.com/en-us/dynamics365/developer/reference/entities/incident
 */
import { uuidOf } from '../core.ts'

/** As `AttributeType` says it. A list of choices calls itself `Virtual` there. */
export type ColumnType = 'Uniqueidentifier' | 'String' | 'Memo' | 'Integer' | 'BigInt' | 'Decimal' | 'Double' | 'Money' | 'Boolean' | 'DateTime' | 'Picklist' | 'State' | 'Status' | 'MultiSelectPicklist' | 'Lookup' | 'Customer' | 'Owner' | 'PartyList'

export interface Choice { value: number; label: string; /** For a status: the state that goes with it. */ state?: number }
export interface Column {
  name: string
  /** With capitals, as somebody has written it: `new_Machine`. A lookup of the company is written with it. */
  schema: string
  label: string
  type: ColumnType
  most?: number
  choices?: readonly Choice[]
  /** For a lookup: which tables, and the name that a change writes. */
  to?: ReadonlyArray<{ table: string; as: string }>
  needed?: 'SystemRequired' | 'ApplicationRequired'
  /** `fixed`: nobody writes it. `once`: only into a new row. */
  written?: 'fixed' | 'once'
  /** Only a profile gives somebody the right to it. */
  isSecured?: true
  format?: 'Email' | 'Url' | 'DateOnly' | 'TextArea'
  /** A time that is the same on each clock: nobody turns it into another zone. */
  isWithoutZone?: true
  /** Digits behind the point. */
  digits?: number
  /** An amount that has as many digits as the company has set for prices, or as its currency has. */
  digitsOf?: 'prices' | 'currency'
  usual?: string | number | boolean
  about?: string
}
export interface Table {
  /** The logical name: `incident`. */
  name: string
  /** What stands in an address: `incidents`. */
  set: string
  label: string
  id: string
  title: string
  columns: readonly Column[]
  isActivity?: true
  /** Not for people: it has no page of its own. */
  isInner?: true
  /** As somebody has written it: `new_Machine`. */
  schema?: string
  /** `Virtual`: its rows lie in another system. */
  kind?: 'Virtual' | 'Elastic'
  /** Old rows of it go to a store for long times, and no question finds them there. */
  isKept?: true
}

type More = Partial<Omit<Column, 'name' | 'label' | 'type'>>
const column = (type: ColumnType) => (name: string, label: string, more: More = {}): Column => ({ name, schema: name, label, type, ...more })
const text = (name: string, label: string, most = 100, more: More = {}): Column => column('String')(name, label, { most, ...more })
const memo = (name: string, label: string, most = 2_000, more: More = {}): Column => column('Memo')(name, label, { most, ...more })
const [whole, money, yes, time] = [column('Integer'), column('Money'), column('Boolean'), column('DateTime')]
const day = (name: string, label: string, more: More = {}): Column => time(name, label, { format: 'DateOnly', ...more })
const choice = (name: string, label: string, choices: Readonly<Record<number, string>>, more: More = {}): Column => column('Picklist')(name, label, { choices: Object.entries(choices).map(([value, title]) => ({ value: Number(value), label: title })), ...more })
/** `ways`: `{ contact: 'customerid_contact' }`. */
const to = (name: string, label: string, ways: Readonly<Record<string, string>>, more: More = {}, type: ColumnType = 'Lookup'): Column => column(type)(name, label, { to: Object.entries(ways).map(([table, as]) => ({ table, as })), ...more })
const state = (states: Readonly<Record<number, string>>, statuses: ReadonlyArray<readonly [value: number, label: string, state: number]>): Column[] => [
  { ...choice('statecode', 'Status', states), type: 'State', needed: 'SystemRequired' },
  { name: 'statuscode', schema: 'statuscode', label: 'Status Reason', type: 'Status', choices: statuses.map(([value, label, of]) => ({ value, label, state: of })) },
]
const OWNER = to('ownerid', 'Owner', { systemuser: 'ownerid', team: 'ownerid' }, { needed: 'SystemRequired' }, 'Owner')
const TIMES = [time('createdon', 'Created On', { written: 'fixed' }), to('createdby', 'Created By', { systemuser: 'createdby' }, { written: 'fixed' }), time('modifiedon', 'Modified On', { written: 'fixed' }), to('modifiedby', 'Modified By', { systemuser: 'modifiedby' }, { written: 'fixed' })]
const id = (name: string, label: string): Column => column('Uniqueidentifier')(name, label, { needed: 'SystemRequired', written: 'once' })
/** What each table has beside its own columns. */
export const SYSTEM_COLUMNS: readonly Column[] = [...state({ 0: 'Active', 1: 'Inactive' }, [[1, 'Active', 0], [2, 'Inactive', 1]]), OWNER, ...TIMES]
export const idColumn = id
/** Two of these can be made one. The other one stays there, turned off, and names the one that is left. */
const MERGES = (table: string): Column[] => [to('masterid', 'Master ID', { [table]: 'masterid' }, { written: 'fixed' }), yes('merged', 'Merged', { written: 'fixed', usual: false })]
const PLACE = [text('address1_line1', 'Address 1: Street 1', 250), text('address1_city', 'Address 1: City', 80), text('address1_postalcode', 'Address 1: ZIP/Postal Code', 20), text('address1_country', 'Address 1: Country/Region', 80)]
const ACTIVE = state({ 0: 'Active', 1: 'Inactive' }, [[1, 'Active', 0], [2, 'Inactive', 1]])
/** What an activity or a note can be about. */
const ABOUT = ['incident', 'contact', 'account', 'opportunity', 'lead', 'new_machine']
const about = (name: string, suffix: string): Column => to(name, 'Regarding', Object.fromEntries(ABOUT.map((table) => [table, `${name}_${table}${suffix}`])))
const PEOPLE = { account: 'to_account', contact: 'to_contact', queue: 'to_queue', systemuser: 'to_systemuser' }

export const TABLES: readonly Table[] = [
  {
    name: 'incident', set: 'incidents', label: 'Case', id: 'incidentid', title: 'title',
    columns: [
      id('incidentid', 'Case'), ...MERGES('incident'), text('ticketnumber', 'Case Number', 100, { written: 'fixed' }), text('title', 'Case Title', 200, { needed: 'ApplicationRequired' }), memo('description', 'Description'),
      ...state({ 0: 'Active', 1: 'Resolved', 2: 'Cancelled' }, [[1, 'In Progress', 0], [2, 'On Hold', 0], [3, 'Waiting for Details', 0], [4, 'Researching', 0], [5, 'Problem Solved', 1], [1000, 'Information Provided', 1], [6, 'Cancelled', 2], [2000, 'Merged', 2]]),
      choice('prioritycode', 'Priority', { 1: 'High', 2: 'Normal', 3: 'Low' }, { usual: 2 }), choice('caseorigincode', 'Origin', { 1: 'Phone', 2: 'Email', 3: 'Web' }), choice('casetypecode', 'Case Type', { 1: 'Question', 2: 'Problem', 3: 'Request' }),
      to('customerid', 'Customer', { account: 'customerid_account', contact: 'customerid_contact' }, { needed: 'SystemRequired' }, 'Customer'), to('primarycontactid', 'Contact', { contact: 'primarycontactid' }),
      day('followupby', 'Follow Up By'), time('resolveby', 'Resolve By'), yes('isescalated', 'Is Escalated', { usual: false }), OWNER, ...TIMES,
      choice('new_contractlevel', 'Contract level', { 100_000_000: 'Gold', 100_000_001: 'Silver', 100_000_002: 'Ohne Vertrag' }, { schema: 'new_ContractLevel', about: 'What the customer pays for' }), text('new_serialnumber', 'Serial number', 255, { schema: 'new_SerialNumber' }),
      money('new_refund', 'Refund', { schema: 'new_Refund' }), whole('new_floor', 'Floor', { schema: 'new_Floor' }), yes('new_isurgent', 'Somebody waits', { schema: 'new_IsUrgent', usual: false }), day('new_dueday', 'Due day', { schema: 'new_DueDay' }), time('new_visit', 'Visit', { schema: 'new_Visit' }),
      { ...choice('new_machines', 'Machines', { 100_000_000: 'Drucker', 100_000_001: 'Scanner', 100_000_002: 'Telefon' }, { schema: 'new_Machines' }), type: 'MultiSelectPicklist' },
      to('new_machine', 'Machine', { new_machine: 'new_Machine' }, { schema: 'new_Machine' }), to('new_partner', 'Partner', { account: 'new_Partner_account', contact: 'new_Partner_contact' }, { schema: 'new_Partner' }, 'Customer'), money('new_margin', 'Margin', { schema: 'new_Margin', isSecured: true }),
    ],
  },
  {
    name: 'contact', set: 'contacts', label: 'Contact', id: 'contactid', title: 'fullname',
    columns: [
      id('contactid', 'Contact'), ...MERGES('contact'), text('firstname', 'First Name', 50), text('lastname', 'Last Name', 50, { needed: 'ApplicationRequired' }), text('fullname', 'Full Name', 160, { written: 'fixed' }), text('emailaddress1', 'Email', 100, { format: 'Email' }), text('telephone1', 'Business Phone', 50), text('mobilephone', 'Mobile Phone', 50),
      text('jobtitle', 'Job Title', 100), to('parentcustomerid', 'Company Name', { account: 'parentcustomerid_account', contact: 'parentcustomerid_contact' }, {}, 'Customer'), ...PLACE, memo('description', 'Description'), yes('donotemail', 'Do not allow Emails', { usual: false }), ...ACTIVE, OWNER, ...TIMES,
      choice('new_language', 'Language', { 100_000_000: 'Deutsch', 100_000_001: 'English' }, { schema: 'new_Language' }),
    ],
  },
  {
    name: 'account', set: 'accounts', label: 'Account', id: 'accountid', title: 'name',
    columns: [
      id('accountid', 'Account'), ...MERGES('account'), text('name', 'Account Name', 160, { needed: 'ApplicationRequired' }), text('accountnumber', 'Account Number', 20), choice('customertypecode', 'Relationship Type', { 3: 'Customer', 5: 'Partner', 8: 'Prospect' }), choice('industrycode', 'Industry', { 1: 'Accounting', 6: 'Business Services', 7: 'Consulting' }),
      text('telephone1', 'Main Phone', 50), text('websiteurl', 'Website', 200, { format: 'Url' }), text('emailaddress1', 'Email', 100, { format: 'Email' }), whole('numberofemployees', 'Number of Employees'), money('revenue', 'Annual Revenue'), to('primarycontactid', 'Primary Contact', { contact: 'primarycontactid' }),
      ...PLACE, memo('description', 'Description'), yes('donotemail', 'Do not allow Emails', { usual: false }), ...ACTIVE, OWNER, ...TIMES, choice('new_contractlevel', 'Contract level', { 100_000_000: 'Gold', 100_000_001: 'Silver' }, { schema: 'new_ContractLevel' }),
    ],
  },
  {
    name: 'opportunity', set: 'opportunities', label: 'Opportunity', id: 'opportunityid', title: 'name',
    columns: [
      id('opportunityid', 'Opportunity'), text('name', 'Topic', 300, { needed: 'ApplicationRequired' }), to('customerid', 'Potential Customer', { account: 'customerid_account', contact: 'customerid_contact' }, { written: 'fixed' }, 'Customer'),
      to('parentaccountid', 'Account', { account: 'parentaccountid' }), to('parentcontactid', 'Contact', { contact: 'parentcontactid' }), money('estimatedvalue', 'Est. revenue'), day('estimatedclosedate', 'Est. close date'), whole('closeprobability', 'Probability'),
      choice('opportunityratingcode', 'Rating', { 1: 'Hot', 2: 'Warm', 3: 'Cold' }, { usual: 2 }), choice('salesstage', 'Sales Stage', { 0: 'Qualify', 1: 'Develop', 2: 'Propose', 3: 'Close' }), ...state({ 0: 'Open', 1: 'Won', 2: 'Lost' }, [[1, 'In Progress', 0], [2, 'On Hold', 0], [3, 'Won', 1], [4, 'Canceled', 2], [5, 'Out-Sold', 2]]),
      memo('description', 'Description'), OWNER, ...TIMES,
    ],
  },
  { name: 'lead', set: 'leads', label: 'Lead', id: 'leadid', title: 'fullname', columns: [id('leadid', 'Lead'), ...MERGES('lead'), text('subject', 'Topic', 300, { needed: 'ApplicationRequired' }), text('firstname', 'First Name', 50), text('lastname', 'Last Name', 50, { needed: 'ApplicationRequired' }), text('fullname', 'Name', 160, { written: 'fixed' }), text('companyname', 'Company Name', 100), text('emailaddress1', 'Email', 100, { format: 'Email' }), ...ACTIVE, OWNER, ...TIMES] },
  { name: 'new_machine', set: 'new_machines', label: 'Machine', id: 'new_machineid', title: 'new_name', columns: [id('new_machineid', 'Machine'), text('new_name', 'Name', 100, { schema: 'new_Name', needed: 'ApplicationRequired' }), text('new_place', 'Place', 50, { schema: 'new_Place' }), whole('new_built', 'Built', { schema: 'new_Built' }), to('new_account', 'Account', { account: 'new_Account' }, { schema: 'new_Account' }), ...ACTIVE, OWNER, ...TIMES] },
  {
    name: 'email', set: 'emails', label: 'Email', id: 'activityid', title: 'subject', isActivity: true,
    columns: [
      id('activityid', 'Email Message'), text('subject', 'Subject', 800), memo('description', 'Description', 1_073_741_823, { format: 'Email' }), yes('directioncode', 'Direction', { usual: true }), about('regardingobjectid', '_email'), text('sender', 'From', 250, { written: 'fixed' }), text('torecipients', 'To Recipients', 500, { written: 'fixed' }),
      to('emailsender', 'Sender', { account: 'emailsender_account', contact: 'emailsender_contact', queue: 'emailsender_queue', systemuser: 'emailsender_systemuser' }, { written: 'fixed' }), column('PartyList')('from', 'From', { to: Object.entries(PEOPLE).map(([table, as]) => ({ table, as })) }), column('PartyList')('to', 'To', { to: Object.entries(PEOPLE).map(([table, as]) => ({ table, as })) }),
      time('senton', 'Date Sent', { written: 'fixed' }), whole('attachmentcount', 'Attachment Count', { written: 'fixed', usual: 0 }), ...state({ 0: 'Open', 1: 'Completed', 2: 'Canceled' }, [[1, 'Draft', 0], [2, 'Completed', 1], [3, 'Sent', 1], [4, 'Received', 1], [6, 'Pending Send', 1], [7, 'Sending', 1], [8, 'Failed', 0], [5, 'Canceled', 2]]), OWNER, ...TIMES,
    ],
  },
  {
    name: 'task', set: 'tasks', label: 'Task', id: 'activityid', title: 'subject', isActivity: true,
    columns: [id('activityid', 'Task'), text('subject', 'Subject', 200, { needed: 'ApplicationRequired' }), memo('description', 'Description'), time('scheduledend', 'Due Date'), about('regardingobjectid', '_task'), choice('prioritycode', 'Priority', { 0: 'Low', 1: 'Normal', 2: 'High' }, { usual: 1 }), ...state({ 0: 'Open', 1: 'Completed', 2: 'Canceled' }, [[2, 'Not Started', 0], [3, 'In Progress', 0], [5, 'Completed', 1], [6, 'Canceled', 2]]), OWNER, ...TIMES],
  },
  {
    name: 'annotation', set: 'annotations', label: 'Note', id: 'annotationid', title: 'subject',
    columns: [id('annotationid', 'Note'), text('subject', 'Title', 500), memo('notetext', 'Description', 100_000), about('objectid', ''), yes('isdocument', 'Is Document', { usual: false }), text('filename', 'File Name', 255), text('mimetype', 'Mime Type', 256), whole('filesize', 'File Size (Bytes)', { written: 'fixed' }), text('documentbody', 'Document', 1_073_741_823, { format: 'TextArea' }), OWNER, ...TIMES],
  },
  { name: 'activitymimeattachment', set: 'activitymimeattachments', label: 'Attachment', id: 'activitymimeattachmentid', title: 'filename', isInner: true, columns: [id('activitymimeattachmentid', 'Attachment'), text('filename', 'File Name', 255), text('mimetype', 'Mime Type', 256), whole('filesize', 'File Size (Bytes)', { written: 'fixed' }), text('body', 'Body', 1_073_741_823, { format: 'TextArea' }), to('objectid', 'Item', { email: 'objectid_email' }, { needed: 'SystemRequired', written: 'once' })] },
  { name: 'incidentresolution', set: 'incidentresolutions', label: 'Case Resolution', id: 'activityid', title: 'subject', isActivity: true, columns: [id('activityid', 'Case Resolution'), text('subject', 'Subject', 200), memo('description', 'Description'), to('incidentid', 'Case', { incident: 'incidentid' }), ...TIMES] },
  { name: 'queue', set: 'queues', label: 'Queue', id: 'queueid', title: 'name', columns: [id('queueid', 'Queue'), text('name', 'Name', 200, { needed: 'ApplicationRequired' }), text('emailaddress', 'Incoming Email', 100, { format: 'Email' }), choice('queueviewtype', 'Type', { 0: 'Public', 1: 'Private' }, { usual: 0 }), ...ACTIVE, OWNER, ...TIMES] },
  { name: 'team', set: 'teams', label: 'Team', id: 'teamid', title: 'name', columns: [id('teamid', 'Team'), text('name', 'Team Name', 160, { needed: 'ApplicationRequired' }), text('emailaddress', 'Email', 100, { format: 'Email' }), ...TIMES] },
  {
    name: 'transactioncurrency', set: 'transactioncurrencies', label: 'Currency', id: 'transactioncurrencyid', title: 'currencyname',
    columns: [id('transactioncurrencyid', 'Transaction Currency'), text('currencyname', 'Currency Name', 100, { needed: 'ApplicationRequired' }), text('isocurrencycode', 'Currency Code', 5), text('currencysymbol', 'Currency Symbol', 13), column('Decimal')('exchangerate', 'Exchange Rate', { digits: 12 }), whole('currencyprecision', 'Currency Precision', { usual: 2 }), ...TIMES],
  },
  { name: 'systemuser', set: 'systemusers', label: 'User', id: 'systemuserid', title: 'fullname', columns: [id('systemuserid', 'User'), text('fullname', 'Full Name', 200, { written: 'fixed' }), text('domainname', 'User Name', 1024), text('internalemailaddress', 'Primary Email', 100, { format: 'Email' }), text('title', 'Title', 128), yes('isdisabled', 'Status', { usual: false }), choice('accessmode', 'Access Mode', { 0: 'Read-Write', 4: 'Non-interactive' }, { usual: 0 }), column('Uniqueidentifier')('applicationid', 'Application ID'), ...TIMES] },
]
export const tableOf = (name: string): Table | null => TABLES.find((one) => one.name === name) ?? null
export const tableIn = (set: string): Table | null => TABLES.find((one) => one.set === set) ?? null
/** What a role can allow with the rows of a table. */
export const RIGHTS = ['Read', 'Create', 'Write', 'Delete', 'Append', 'AppendTo', 'Assign', 'Share'] as const
export const rightId = (right: string, table: string): string => uuidOf(`dynamics/right/${right}/${table}`)
/** `_customerid_value`: how a lookup is called in an answer. */
export const shownAs = ({ name, to: ways, type }: Column): string => (ways && type !== 'PartyList' ? `_${name}_value` : name)
export const columnId = (table: string, name: string): string => uuidOf(`dynamics/column/${table}.${name}`)

// ── The description of the tables ──────────────────────────────────────────────────────────

const words = (label: string | undefined) => {
  const one = label === undefined ? null : { Label: label, LanguageCode: 1033, IsManaged: true, MetadataId: null, HasChanged: null }
  return { LocalizedLabels: one ? [one] : [], UserLocalizedLabel: one }
}
const OF_TYPE: Readonly<Record<ColumnType, string>> = { Uniqueidentifier: 'UniqueIdentifier', String: 'String', Memo: 'Memo', Integer: 'Integer', BigInt: 'BigInt', Decimal: 'Decimal', Double: 'Double', Money: 'Money', Boolean: 'Boolean', DateTime: 'DateTime', Picklist: 'Picklist', State: 'State', Status: 'Status', MultiSelectPicklist: 'MultiSelectPicklist', Lookup: 'Lookup', Customer: 'Lookup', Owner: 'Lookup', PartyList: 'Lookup' }
const TYPE_NAMES: Partial<Record<ColumnType, string>> = { MultiSelectPicklist: 'MultiSelectPicklistType' }

/** One column with all that `AttributeMetadata` says about it. Whoever asks for less gets null in the other places. */
function describedColumn(table: Table, { name, schema, label, type, most, choices, to: ways, needed, written, isSecured, format, usual, about: help, digits, digitsOf, isWithoutZone }: Column): Record<string, unknown> {
  const options = choices?.map(({ value, label: title, state: of }) => ({ Value: value, Label: words(title), Description: words(undefined), Color: null, IsManaged: true, ExternalValue: null, ParentValues: [], ...(of !== undefined && { State: of, TransitionData: null }) }))
  return {
    '@odata.type': `#Microsoft.Dynamics.CRM.Complex${OF_TYPE[type]}AttributeMetadata`,
    LogicalName: name, SchemaName: schema, MetadataId: columnId(table.name, name), HasChanged: null, AttributeOf: null, EntityLogicalName: table.name,
    AttributeType: type === 'MultiSelectPicklist' ? 'Virtual' : type, AttributeTypeName: { Value: TYPE_NAMES[type] ?? `${type}Type` }, DisplayName: words(label), Description: words(help), IsCustomAttribute: name.startsWith('new_'), IsPrimaryId: name === table.id, IsPrimaryName: name === table.title,
    IsSecured: isSecured === true, IsValidForRead: true, IsValidForCreate: written !== 'fixed', IsValidForUpdate: written === undefined, IsValidODataAttribute: true, RequiredLevel: { Value: needed ?? 'None', CanBeChanged: true, ManagedPropertyLogicalName: 'canmodifyrequirementlevelsettings' },
    ...(most !== undefined && { MaxLength: most }), ...(type === 'DateTime' && { Format: format === 'DateOnly' ? 'DateOnly' : 'DateAndTime', DateTimeBehavior: { Value: format === 'DateOnly' ? 'DateOnly' : isWithoutZone ? 'TimeZoneIndependent' : 'UserLocal' } }), ...((type === 'Decimal' || type === 'Double') && { Precision: digits ?? 2, MinValue: -100_000_000_000, MaxValue: 100_000_000_000 }), ...(type === 'Money' && { Precision: digits ?? 2, PrecisionSource: digitsOf === 'currency' ? 2 : digitsOf === 'prices' ? 1 : 0, MinValue: -922_337_203_685_477, MaxValue: 922_337_203_685_477 }),
    ...(ways && { Targets: ways.map(({ table: target }) => target) }), ...(type === 'Picklist' && { DefaultFormValue: typeof usual === 'number' ? usual : -1 }),
    ...(options && { OptionSet: { Options: options, IsGlobal: false, OptionSetType: type === 'MultiSelectPicklist' ? 'Picklist' : type } }),
    ...(type === 'Boolean' && { DefaultValue: usual === true, OptionSet: { TrueOption: { Value: 1, Label: words('Yes') }, FalseOption: { Value: 0, Label: words('No') }, OptionSetType: 'Boolean' } }),
  }
}
/** What stands beside a choice, a lookup and a yes: its words. Nobody can ask for one of them in this interface. */
const wordsBeside = (table: Table, { name, schema }: Column): Record<string, unknown> => ({
  '@odata.type': '#Microsoft.Dynamics.CRM.ComplexAttributeMetadata', LogicalName: `${name}name`, SchemaName: `${schema}Name`, MetadataId: columnId(table.name, `${name}name`), HasChanged: null, AttributeOf: name, EntityLogicalName: table.name, AttributeType: 'Virtual', AttributeTypeName: { Value: 'VirtualType' }, DisplayName: words(undefined), Description: words(undefined),
  IsCustomAttribute: name.startsWith('new_'), IsPrimaryId: false, IsPrimaryName: false, IsSecured: false, IsValidForRead: true, IsValidForCreate: false, IsValidForUpdate: false, IsValidODataAttribute: false, RequiredLevel: { Value: 'None', CanBeChanged: true, ManagedPropertyLogicalName: 'canmodifyrequirementlevelsettings' },
})

const schemaOf = ({ name, schema }: Table): string => schema ?? (name.startsWith('new_') ? `new_${name[4]!.toUpperCase()}${name.slice(5)}` : name[0]!.toUpperCase() + name.slice(1))
export function describedTable(table: Table, columns: readonly Column[]): Record<string, unknown> {
  const { name, set, label, id: number, title, isActivity, isInner, kind, isKept } = table
  return {
    LogicalName: name, SchemaName: schemaOf(table), MetadataId: uuidOf(`dynamics/table/${name}`), HasChanged: null, EntitySetName: set, PrimaryIdAttribute: number, PrimaryNameAttribute: title, DisplayName: words(label), DisplayCollectionName: words(`${label}s`),
    IsCustomEntity: name.startsWith('new_'), IsActivity: isActivity === true, IsValidForAdvancedFind: { Value: isInner !== true, CanBeChanged: true, ManagedPropertyLogicalName: 'canmodifyadvancedfind' }, IsPrivate: isInner === true, IsIntersect: false, IsLogicalEntity: false, TableType: kind ?? 'Standard', IsRetentionEnabled: isKept === true,
    Privileges: RIGHTS.map((right) => ({ CanBeBasic: true, CanBeDeep: true, CanBeGlobal: true, CanBeLocal: true, CanBeEntityReference: false, CanBeParentEntityReference: false, CanBeRecordFilter: true, Name: `prv${right}${schemaOf(table)}`, PrivilegeId: rightId(right, name), PrivilegeType: right })),
    Attributes: columns.flatMap((column) => [describedColumn(table, column), ...(column.choices || column.type === 'Boolean' || (column.to && column.type !== 'PartyList') ? [wordsBeside(table, column)] : [])]),
    ManyToOneRelationships: columns.filter(({ type }) => type !== 'PartyList').flatMap((column) => (column.type === 'Owner' ? [{ table: 'owner', as: column.name }] : (column.to ?? [])).map(({ table: target, as }) => ({
      SchemaName: `${name}_${target}_${column.name}`, MetadataId: uuidOf(`dynamics/way/${name}.${column.name}/${target}`), HasChanged: null, ReferencedEntity: target, ReferencedAttribute: `${target}id`, ReferencingEntity: name, ReferencingAttribute: column.name, ReferencingEntityNavigationPropertyName: as, ReferencedEntityNavigationPropertyName: `${name}_${column.name}`, RelationshipType: 'OneToManyRelationship',
    }))),
  }
}
