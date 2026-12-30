/** The kinds of records of the made-up Salesforce, with the fields that the company has added: every name that ends in `__c` is one of those. */
import type { AskedField, FieldKind } from './soql.ts'

export interface Field extends AskedField {
  label: string
  /** The most signs, or the digits before and behind the point. */
  length?: number
  digits?: readonly [whole: number, behind: number]
  choices?: ReadonlyArray<readonly [value: string, label: string]>
  /** Only the listed choices can be written. */
  isStrict?: true
  /** A new record needs it, and nobody fills it in by itself. */
  isNeeded?: true
  /** `fixed`: nobody writes it. `once`: only into a new record. */
  written?: 'fixed' | 'once'
  help?: string
  /** What stands there when nobody says something. */
  usual?: string | number | boolean
}
export interface Kind {
  name: string
  label: string
  /** The first three signs of the number of such a record. */
  prefix: string
  fields: readonly Field[]
  /** The interface for people (`/ui-api`) does not know every kind. */
  isOutsideUi?: true
  /** Different forms of one kind, each with rules of its own. The first one is the usual one. */
  forms?: ReadonlyArray<{ id: string; name: string; label: string; needs?: { field: string; says: string } }>
}

const field = (type: FieldKind) => (name: string, label: string, more: Partial<Field> = {}): Field => ({ name, label, type, ...more })
const text = field('string')
const long = (name: string, label: string, length = 32_000, more: Partial<Field> = {}): Field => ({ name, label, type: 'textarea', length, isLong: true, ...more })
const yes = (name: string, label: string, more: Partial<Field> = {}): Field => ({ name, label, type: 'boolean', usual: false, ...more })
const choice = (name: string, label: string, choices: string[], more: Partial<Field> = {}): Field => ({ name, label, type: 'picklist', length: 255, choices: choices.map((one) => [one, one] as const), ...more })
const money = (name: string, label: string, more: Partial<Field> = {}): Field => ({ name, label, type: 'currency', digits: [16, 2], ...more })
const to = (name: string, label: string, kinds: string[], way: string, more: Partial<Field> = {}): Field => ({ name, label, type: 'reference', to: kinds, way, ...more })
const time = (name: string, label: string): Field => ({ name, label, type: 'datetime', written: 'fixed' })

const ID: Field = { name: 'Id', label: 'Record ID', type: 'id', written: 'fixed' }
const OWNER = to('OwnerId', 'Owner ID', ['User'], 'Owner')
const TIMES = [time('CreatedDate', 'Created Date'), to('CreatedById', 'Created By ID', ['User'], 'CreatedBy', { written: 'fixed' }), time('LastModifiedDate', 'Last Modified Date'), time('SystemModstamp', 'System Modstamp')]
const PLACE = (kind: string): Field[] => [text(`${kind}Street`, `${kind} Street`, { type: 'textarea', length: 255 }), text(`${kind}City`, `${kind} City`, { length: 40 }), text(`${kind}PostalCode`, `${kind} Zip/Postal Code`, { length: 20 }), text(`${kind}Country`, `${kind} Country`, { length: 80 }), { name: `${kind}Address`, label: `${kind} Address`, type: 'address', written: 'fixed' }]
const PERSON = [text('FirstName', 'First Name', { length: 40 }), text('LastName', 'Last Name', { length: 80, isNeeded: true }), text('Name', 'Full Name', { length: 121, written: 'fixed' }), text('Title', 'Title', { length: 128 }), text('Email', 'Email', { type: 'email', length: 80 }), text('Phone', 'Phone', { type: 'phone', length: 40 }), text('MobilePhone', 'Mobile Phone', { type: 'phone', length: 40 })]
const FOLDED = (title: string): Field[] => [text(title, title, { length: 80, written: 'fixed' }), text('DeveloperName', 'Unique Name', { length: 80, written: 'fixed' }), text('FolderName', 'Folder Name', { length: 80, written: 'fixed' }), text('Description', 'Description', { length: 255, written: 'fixed' })]
const INDUSTRIES = ['Agriculture', 'Banking', 'Chemicals', 'Engineering', 'Retail', 'Other']

export const KINDS: readonly Kind[] = [
  {
    name: 'Case', label: 'Case', prefix: '500',
    forms: [{ id: '012000000000001AAA', name: 'Question', label: 'Question' }, { id: '012000000000002AAA', name: 'Return', label: 'Rückgabe', needs: { field: 'Serial_Number__c', says: 'A return needs the serial number.' } }],
    fields: [
      ID, text('CaseNumber', 'Case Number', { length: 30, written: 'fixed' }), text('Subject', 'Subject', { length: 255 }), long('Description', 'Description'), choice('Status', 'Status', ['New', 'Working', 'Escalated', 'Closed'], { usual: 'New' }),
      choice('Priority', 'Priority', ['High', 'Medium', 'Low'], { usual: 'Medium' }), choice('Origin', 'Case Origin', ['Phone', 'Email', 'Web']), choice('Reason', 'Case Reason', ['Installation', 'Breakdown', 'Other']), choice('Type', 'Type', ['Mechanical', 'Electrical']),
      yes('IsClosed', 'Closed', { written: 'fixed' }), yes('IsEscalated', 'Escalated'), to('ContactId', 'Contact ID', ['Contact'], 'Contact'), to('AccountId', 'Account ID', ['Account'], 'Account'), to('ParentId', 'Parent Case ID', ['Case'], 'Parent'),
      to('OwnerId', 'Owner ID', ['User', 'Group'], 'Owner'), { name: 'RecordTypeId', label: 'Record Type ID', type: 'reference', to: ['RecordType'], way: 'RecordType' }, text('SuppliedEmail', 'Email Address', { type: 'email', length: 80 }), text('SuppliedName', 'Name', { length: 80 }), time('ClosedDate', 'Closed Date'), ...TIMES,
      choice('Contract_Level__c', 'Contract level', ['Gold', 'Silver', 'Ohne Vertrag'], { isStrict: true, help: 'What the customer pays for' }), text('Serial_Number__c', 'Serial number', { length: 255 }), money('Refund__c', 'Refund'), field('double')('Pages__c', 'Pages', { digits: [6, 0] }),
      field('date')('Due_Day__c', 'Due day'), field('datetime')('Visit__c', 'Visit'), { name: 'Machines__c', label: 'Machines', type: 'multipicklist', length: 4_099, choices: [['Printer', 'Drucker'], ['Scanner', 'Scanner'], ['Phone', 'Telefon']], isStrict: true }, yes('On_Site__c', 'On site'),
      to('Machine__c', 'Machine', ['Machine__c'], 'Machine__r'), money('Margin__c', 'Margin', { written: 'fixed' }),
    ],
  },
  { name: 'Contact', label: 'Contact', prefix: '003', fields: [ID, ...PERSON, to('AccountId', 'Account ID', ['Account'], 'Account'), OWNER, long('Description', 'Contact Description'), ...PLACE('Mailing'), yes('HasOptedOutOfEmail', 'Email Opt Out'), ...TIMES, choice('Language__c', 'Language', ['de', 'en'], { isStrict: true })] },
  { name: 'Account', label: 'Account', prefix: '001', fields: [ID, text('Name', 'Account Name', { length: 255, isNeeded: true }), text('AccountNumber', 'Account Number', { length: 40 }), choice('Type', 'Account Type', ['Prospect', 'Customer', 'Partner']), choice('Industry', 'Industry', INDUSTRIES), text('Phone', 'Account Phone', { type: 'phone', length: 40 }), text('Website', 'Website', { type: 'url', length: 255 }), money('AnnualRevenue', 'Annual Revenue', { digits: [18, 0] }), field('int')('NumberOfEmployees', 'Employees'), to('ParentId', 'Parent Account ID', ['Account'], 'Parent'), OWNER, long('Description', 'Account Description'), ...PLACE('Billing'), ...TIMES, choice('Contract_Level__c', 'Contract level', ['Gold', 'Silver'], { isStrict: true })] },
  { name: 'Lead', label: 'Lead', prefix: '00Q', fields: [ID, ...PERSON, text('Company', 'Company', { length: 255, isNeeded: true }), choice('Status', 'Status', ['Open - Not Contacted', 'Working - Contacted', 'Closed - Converted', 'Closed - Not Converted'], { usual: 'Open - Not Contacted' }), choice('LeadSource', 'Lead Source', ['Web', 'Phone Inquiry', 'Partner Referral', 'Other']), yes('IsConverted', 'Converted', { written: 'fixed' }), OWNER, long('Description', 'Description'), yes('HasOptedOutOfEmail', 'Email Opt Out'), ...TIMES, field('double')('Score__c', 'Score', { digits: [3, 0] })] },
  { name: 'Opportunity', label: 'Opportunity', prefix: '006', fields: [ID, text('Name', 'Name', { length: 120, isNeeded: true }), to('AccountId', 'Account ID', ['Account'], 'Account'), money('Amount', 'Amount'), choice('StageName', 'Stage', ['Prospecting', 'Negotiation', 'Closed Won', 'Closed Lost'], { isNeeded: true }), field('date')('CloseDate', 'Close Date', { isNeeded: true }), field('percent')('Probability', 'Probability (%)', { digits: [3, 0], usual: 10 }), yes('IsClosed', 'Closed', { written: 'fixed' }), yes('IsWon', 'Won', { written: 'fixed' }), OWNER, long('Description', 'Description'), ...TIMES, choice('Region__c', 'Region', ['North', 'South, coast', 'West'], { isStrict: true })] },
  { name: 'Task', label: 'Task', prefix: '00T', fields: [ID, text('Subject', 'Subject', { type: 'picklist', length: 255, choices: [['Call', 'Call'], ['Email', 'Email']] }), choice('Status', 'Status', ['Not Started', 'In Progress', 'Completed'], { usual: 'Not Started' }), choice('Priority', 'Priority', ['High', 'Normal', 'Low'], { usual: 'Normal' }), field('date')('ActivityDate', 'Due Date Only'), long('Description', 'Description'), to('WhoId', 'Name ID', ['Contact', 'Lead'], 'Who'), to('WhatId', 'Related To ID', ['Case', 'Account', 'Opportunity'], 'What'), OWNER, yes('IsClosed', 'Closed', { written: 'fixed' }), ...TIMES] },
  { name: 'Machine__c', label: 'Machine', prefix: 'a01', fields: [ID, text('Name', 'Machine Name', { length: 80, isNeeded: true }), text('Place__c', 'Place', { length: 50 }), field('int')('Built__c', 'Built'), to('Account__c', 'Account', ['Account'], 'Account__r', { written: 'once' }), OWNER, ...TIMES] },
  { name: 'User', label: 'User', prefix: '005', fields: [ID, text('Name', 'Full Name', { written: 'fixed' }), text('Username', 'Username'), text('Email', 'Email', { type: 'email' }), text('Title', 'Title'), yes('IsActive', 'Active'), choice('UserType', 'User Type', ['Standard', 'AutomatedProcess'], { written: 'fixed' }), ...TIMES] },
  { name: 'Group', label: 'Group', prefix: '00G', isOutsideUi: true, fields: [ID, text('Name', 'Name'), text('DeveloperName', 'Developer Name'), choice('Type', 'Type', ['Queue', 'Regular'])] },
  { name: 'CaseComment', label: 'Case Comment', prefix: '00a', isOutsideUi: true, fields: [ID, to('ParentId', 'Parent ID', ['Case'], 'Parent', { isNeeded: true, written: 'once' }), yes('IsPublished', 'Published'), text('CommentBody', 'Body', { type: 'textarea', length: 4_000 }), ...TIMES] },
  {
    name: 'EmailMessage', label: 'Email Message', prefix: '02s',
    fields: [ID, to('ParentId', 'Case ID', ['Case'], 'Parent'), to('RelatedToId', 'Related To ID', ['Case', 'Account', 'Opportunity'], 'RelatedTo'), text('Subject', 'Subject', { length: 3_000 }), long('TextBody', 'Text Body', 131_072), long('HtmlBody', 'HTML Body', 131_072), text('FromAddress', 'From Address', { type: 'email', length: 1_000 }), text('FromName', 'From Name', { length: 1_000 }), text('ToAddress', 'To Address', { length: 4_000 }), text('CcAddress', 'CC Address', { length: 4_000 }), yes('Incoming', 'Is Incoming', { written: 'once' }), yes('HasAttachment', 'Has Attachment', { written: 'fixed' }), { name: 'Status', label: 'Status', type: 'picklist', choices: [['0', 'New'], ['1', 'Read'], ['2', 'Replied'], ['3', 'Sent'], ['4', 'Forwarded'], ['5', 'Draft']], usual: '5' }, { name: 'MessageDate', label: 'Message Date', type: 'datetime' }, ...TIMES],
  },
  { name: 'ContentDocument', label: 'Content Document', prefix: '069', fields: [ID, text('Title', 'Title', { length: 255 }), text('FileExtension', 'File Extension', { written: 'fixed' }), text('FileType', 'File Type', { written: 'fixed' }), field('int')('ContentSize', 'Size', { written: 'fixed' }), to('LatestPublishedVersionId', 'Latest Published Version ID', ['ContentVersion'], 'LatestPublishedVersion', { written: 'fixed' }), ...TIMES] },
  { name: 'ContentVersion', label: 'Content Version', prefix: '068', fields: [ID, to('ContentDocumentId', 'ContentDocument ID', ['ContentDocument'], 'ContentDocument', { written: 'once' }), text('Title', 'Title', { length: 255 }), text('PathOnClient', 'Path On Client', { length: 500, written: 'once' }), text('FileExtension', 'File Extension', { written: 'fixed' }), field('int')('ContentSize', 'Size', { written: 'fixed' }), { name: 'VersionData', label: 'Version Data', type: 'base64' }, yes('IsLatest', 'Is Latest', { written: 'fixed' }), to('FirstPublishLocationId', 'First Publish Location ID', ['Case', 'Account'], 'FirstPublishLocation', { written: 'once' }), ...TIMES] },
  { name: 'ContentDocumentLink', label: 'Content Document Link', prefix: '06A', fields: [ID, to('ContentDocumentId', 'ContentDocument ID', ['ContentDocument'], 'ContentDocument', { isNeeded: true }), to('LinkedEntityId', 'Linked Entity ID', ['Case', 'Account'], 'LinkedEntity', { isNeeded: true }), choice('ShareType', 'Share Type', ['V', 'C', 'I'], { usual: 'V' }), time('SystemModstamp', 'System Modstamp')] },
  // SOQL finds them, and only the interface of reports gives what is in them
  { name: 'Report', label: 'Report', prefix: '00O', isOutsideUi: true, fields: [ID, ...FOLDED('Name'), choice('Format', 'Format', ['Tabular', 'Summary', 'Matrix', 'MultiBlock'], { written: 'fixed' }), time('LastRunDate', 'Last Run'), ...TIMES] },
  { name: 'Dashboard', label: 'Dashboard', prefix: '01Z', isOutsideUi: true, fields: [ID, ...FOLDED('Title'), ...TIMES] },
  { name: 'RecordType', label: 'Record Type', prefix: '012', isOutsideUi: true, fields: [ID, text('Name', 'Name'), text('DeveloperName', 'Record Type Name'), text('SobjectType', 'SObject Type Name'), yes('IsActive', 'Active')] },
]
/** In any spelling. */
export const kindOf = (name: string): Kind | null => KINDS.find((one) => one.name.toLowerCase() === name.toLowerCase()) ?? null

/** The 18 signs of a number: three more, which say which of the first fifteen are capitals. */
export function wholeId(prefix: string, number: number): string {
  const short = `${prefix}${number.toString(36).toUpperCase().padStart(12, '0')}`
  const check = [0, 5, 10].map((from) => {
    const bits = [...short.slice(from, from + 5)].reduce((sum, sign, index) => sum + (/[A-Z]/.test(sign) ? 1 << index : 0), 0)
    return 'ABCDEFGHIJKLMNOPQRSTUVWXYZ012345'[bits]
  })
  return short + check.join('')
}

const SOAP: Readonly<Record<string, string>> = { id: 'tns:ID', reference: 'tns:ID', boolean: 'xsd:boolean', int: 'xsd:int', double: 'xsd:double', currency: 'xsd:double', percent: 'xsd:double', date: 'xsd:date', datetime: 'xsd:dateTime', base64: 'xsd:base64Binary', address: 'urn:address' }

/** One kind as `describe` gives it, without the fields that this account may not see. */
export function described({ name, label, prefix, forms = [] }: Kind, fields: readonly Field[], mayWrite: boolean): Record<string, unknown> {
  const usual = { recordTypeId: '012000000000000AAA', name: 'Master', developerName: 'Master', active: true, available: true, defaultRecordTypeMapping: forms.length === 0, master: true }
  return {
    name, label, labelPlural: `${label}s`, keyPrefix: prefix, custom: name.endsWith('__c'), queryable: true, retrieveable: true, searchable: true, createable: mayWrite, updateable: mayWrite, deletable: mayWrite, deprecatedAndHidden: false, layoutable: name !== 'Report' && name !== 'Dashboard',
    recordTypeInfos: [...forms.map((form, index) => ({ recordTypeId: form.id, name: form.label, developerName: form.name, active: true, available: true, defaultRecordTypeMapping: index === 0, master: false })), usual],
    fields: fields.map(({ name: own, label: title, type, length = 0, digits, choices = [], isStrict, isNeeded, written, help, usual: value, to: kinds = [], way, isLong }) => ({
      name: own, label: title, type, soapType: SOAP[type] ?? 'xsd:string', length, byteLength: length * 3, precision: digits ? digits[0] + digits[1] : 0, scale: digits?.[1] ?? 0, digits: 0,
      nillable: isNeeded !== true && type !== 'boolean' && type !== 'id', createable: mayWrite && written !== 'fixed', updateable: mayWrite && written === undefined, defaultedOnCreate: value !== undefined || own === 'OwnerId' || written === 'fixed',
      calculated: false, autoNumber: own === 'CaseNumber', custom: own.endsWith('__c'), filterable: isLong !== true && type !== 'base64' && type !== 'address', sortable: isLong !== true && type !== 'base64' && type !== 'address', unique: false, externalId: false, encrypted: false, deprecatedAndHidden: false, htmlFormatted: false,
      restrictedPicklist: isStrict === true, picklistValues: choices.map(([one, words]) => ({ value: one, label: words, active: true, defaultValue: one === value, validFor: null })), referenceTo: kinds, relationshipName: way ?? null, inlineHelpText: help ?? null, defaultValue: value ?? null,
    })),
  }
}
