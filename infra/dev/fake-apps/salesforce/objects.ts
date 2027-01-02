/** The kinds of records of the made-up Salesforce, with the fields that the company has added: every name that ends in `__c` is one of those. */
import { type AskedField, type FieldKind, UNGROUPED } from './soql.ts'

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
  /** It takes a list of numbers and is never in a question (`JunctionIdList`). */
  isList?: true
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
  /** Only the setup of a company changes it, or what happens to other records. */
  isFixed?: true
  /** Who works with campaigns needs this right at their user. */
  forMarketing?: true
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
/** Two of these can be made one. The other one goes into the recycle bin, and names there the one that is left. */
const MERGES = (name: string): Field[] => [yes('IsDeleted', 'Deleted', { written: 'fixed' }), to('MasterRecordId', 'Master Record ID', [name], 'MasterRecord', { written: 'fixed' })]
const OWNER = to('OwnerId', 'Owner ID', ['User'], 'Owner')
const TIMES = [time('CreatedDate', 'Created Date'), to('CreatedById', 'Created By ID', ['User'], 'CreatedBy', { written: 'fixed' }), time('LastModifiedDate', 'Last Modified Date'), time('SystemModstamp', 'System Modstamp')]
const PLACE = (kind: string): Field[] => [text(`${kind}Street`, `${kind} Street`, { type: 'textarea', length: 255 }), text(`${kind}City`, `${kind} City`, { length: 40 }), text(`${kind}PostalCode`, `${kind} Zip/Postal Code`, { length: 20 }), text(`${kind}Country`, `${kind} Country`, { length: 80 }), { name: `${kind}Address`, label: `${kind} Address`, type: 'address', written: 'fixed' }]
const PERSON = [text('FirstName', 'First Name', { length: 40 }), text('LastName', 'Last Name', { length: 80, isNeeded: true }), text('Name', 'Full Name', { length: 121, written: 'fixed' }), text('Title', 'Title', { length: 128 }), text('Email', 'Email', { type: 'email', length: 80 }), text('Phone', 'Phone', { type: 'phone', length: 40 }), text('MobilePhone', 'Mobile Phone', { type: 'phone', length: 40 })]
const FOLDED = (title: string): Field[] => [text(title, title, { length: 80, written: 'fixed' }), text('DeveloperName', 'Unique Name', { length: 80, written: 'fixed' }), text('FolderName', 'Folder Name', { length: 80, written: 'fixed' }), text('Description', 'Description', { length: 255, written: 'fixed' })]
const SOURCES = ['Web', 'Phone Inquiry', 'Partner Referral', 'Other']
/** A lead can wait in a queue. An account, a contact and a deal cannot. */
const LEAD_OWNER = to('OwnerId', 'Owner ID', ['User', 'Group'], 'Owner')
const BOUNCED = text('EmailBouncedReason', 'Email Bounced Reason', { length: 255, written: 'fixed' })
const INDUSTRIES = ['Agriculture', 'Banking', 'Chemicals', 'Engineering', 'Retail', 'Other']

/**
 * What sales works with beside its leads and deals. The documents: https://developer.salesforce.com/docs/atlas.en-us.object_reference.meta/object_reference/
 * with `sforce_api_objects_` and the name in small letters.
 */
const SALES: readonly Kind[] = [
  {
    name: 'Campaign', label: 'Campaign', prefix: '701', forMarketing: true,
    fields: [
      ID, text('Name', 'Campaign Name', { length: 80, isNeeded: true }), choice('Status', 'Status', ['Planned', 'In Progress', 'Completed', 'Aborted'], { usual: 'Planned' }), choice('Type', 'Type', ['Conference', 'Webinar', 'Trade Show', 'Email', 'Other']), yes('IsActive', 'Active'),
      field('date')('StartDate', 'Start Date'), field('date')('EndDate', 'End Date'), money('ExpectedRevenue', 'Expected Revenue in Campaign'), money('BudgetedCost', 'Budgeted Cost in Campaign'), money('ActualCost', 'Actual Cost in Campaign'), long('Description', 'Description'),
      to('ParentId', 'Parent Campaign ID', ['Campaign'], 'Parent'), OWNER, field('double')('NumberSent', 'Num Sent in Campaign'),
      ...(['Leads', 'ConvertedLeads', 'Contacts', 'Responses', 'Opportunities', 'WonOpportunities'].map((what) => field('int')(`NumberOf${what}`, `${what} in Campaign`, { written: 'fixed', usual: 0 }))),
      money('AmountAllOpportunities', 'Value Opportunities in Campaign', { written: 'fixed', usual: 0 }), money('AmountWonOpportunities', 'Value Won Opportunities in Campaign', { written: 'fixed', usual: 0 }), ...TIMES, text('Region__c', 'Region', { length: 40 }),
    ],
  },
  {
    name: 'CampaignMember', label: 'Campaign Member', prefix: '00v', forMarketing: true,
    fields: [
      ID, to('CampaignId', 'Campaign ID', ['Campaign'], 'Campaign', { isNeeded: true, written: 'once' }), to('ContactId', 'Contact ID', ['Contact'], 'Contact', { written: 'once' }), to('LeadId', 'Lead ID', ['Lead'], 'Lead', { written: 'once' }), choice('Status', 'Status', ['Sent', 'Responded']),
      yes('HasResponded', 'Responded', { written: 'fixed' }), field('date')('FirstRespondedDate', 'First Responded Date', { written: 'fixed' }), text('Name', 'Name', { written: 'fixed' }), text('Email', 'Email', { type: 'email', written: 'fixed' }), text('CompanyOrAccount', 'Company (Account)', { written: 'fixed' }),
      yes('HasOptedOutOfEmail', 'Email Opt Out', { written: 'fixed' }), to('LeadOrContactId', 'Related Record ID', ['Contact', 'Lead'], 'LeadOrContact', { written: 'fixed' }), choice('Type', 'Type', ['Contact', 'Lead'], { written: 'fixed' }), ...TIMES,
    ],
  },
  { name: 'CampaignMemberStatus', label: 'Campaign Member Status', prefix: '01Y', isOutsideUi: true, forMarketing: true, fields: [ID, to('CampaignId', 'Campaign ID', ['Campaign'], 'Campaign', { isNeeded: true, written: 'once' }), text('Label', 'Label', { length: 40, isNeeded: true }), yes('HasResponded', 'Responded'), yes('IsDefault', 'Is Default'), field('int')('SortOrder', 'Sort Order'), ...TIMES] },
  {
    name: 'EmailTemplate', label: 'Email Template', prefix: '00X', isFixed: true,
    fields: [
      ID, text('Name', 'Email Template Name', { length: 80 }), text('DeveloperName', 'Template Unique Name', { length: 80 }), text('Subject', 'Subject', { length: 230 }), long('Body', 'Email Body', 384_000), long('HtmlValue', 'HTML Value', 384_000), choice('TemplateType', 'Template Type', ['text', 'html', 'custom', 'visualforce'], { isStrict: true }),
      choice('UiType', 'UI Type', ['Aloha', 'SFX', 'SFX_Sample'], { isStrict: true }), yes('IsActive', 'Available For Use'), text('FolderName', 'Folder Name'), text('Description', 'Description', { type: 'textarea', length: 255 }), text('RelatedEntityType', 'Related Entity Type'), yes('HasSalesforceFiles', 'Has Salesforce Files Attachments'), text('BrandTemplateId', 'Letterhead ID', { length: 18 }), text('EnhancedLetterheadId', 'Enhanced Letterhead ID', { length: 18 }), ...TIMES,
    ],
  },
  { name: 'Attachment', label: 'Attachment', prefix: '00P', isOutsideUi: true, fields: [ID, to('ParentId', 'Parent ID', ['EmailTemplate', 'Case'], 'Parent', { isNeeded: true, written: 'once' }), text('Name', 'File Name', { length: 255, isNeeded: true }), text('ContentType', 'Content Type', { length: 120 }), field('int')('BodyLength', 'Body Length', { written: 'fixed' }), ...TIMES] },
  { name: 'EmailMessageRelation', label: 'Email Message Relation', prefix: '0DZ', isOutsideUi: true, fields: [ID, to('EmailMessageId', 'Email Message ID', ['EmailMessage'], 'EmailMessage', { isNeeded: true, written: 'once' }), to('RelationId', 'Relation ID', ['Contact', 'Lead', 'User'], 'Relation', { written: 'once' }), choice('RelationType', 'Relation Type', ['ToAddress', 'CcAddress', 'BccAddress', 'FromAddress', 'OtherAddress'], { isStrict: true, written: 'once' }), text('RelationAddress', 'Relation Address', { written: 'once' }), time('CreatedDate', 'Created Date'), time('SystemModstamp', 'System Modstamp')] },
  { name: 'Pricebook2', label: 'Price Book', prefix: '01s', fields: [ID, text('Name', 'Price Book Name', { length: 255, isNeeded: true }), text('Description', 'Description', { length: 255 }), yes('IsActive', 'Active'), yes('IsStandard', 'Is Standard Price Book', { written: 'fixed' }), ...TIMES] },
  { name: 'Product2', label: 'Product', prefix: '01t', fields: [ID, text('Name', 'Product Name', { length: 255, isNeeded: true }), text('ProductCode', 'Product Code', { length: 255 }), text('Description', 'Product Description', { type: 'textarea', length: 4_000 }), choice('Family', 'Product Family', ['Hardware', 'Service', 'None']), yes('IsActive', 'Active'), ...TIMES, text('Warranty__c', 'Warranty', { length: 40 })] },
  { name: 'PricebookEntry', label: 'Price Book Entry', prefix: '01u', isOutsideUi: true, fields: [ID, to('Pricebook2Id', 'Price Book ID', ['Pricebook2'], 'Pricebook2', { isNeeded: true, written: 'once' }), to('Product2Id', 'Product ID', ['Product2'], 'Product2', { isNeeded: true, written: 'once' }), money('UnitPrice', 'List Price', { isNeeded: true }), yes('IsActive', 'Active'), yes('UseStandardPrice', 'Use Standard Price'), text('Name', 'Product Name', { written: 'fixed' }), text('ProductCode', 'Product Code', { written: 'fixed' }), ...TIMES] },
  {
    name: 'OpportunityLineItem', label: 'Opportunity Product', prefix: '00k',
    fields: [
      ID, to('OpportunityId', 'Opportunity ID', ['Opportunity'], 'Opportunity', { isNeeded: true, written: 'once' }), to('PricebookEntryId', 'Price Book Entry ID', ['PricebookEntry'], 'PricebookEntry', { isNeeded: true, written: 'once' }), to('Product2Id', 'Product ID', ['Product2'], 'Product2', { written: 'fixed' }), text('Name', 'Opportunity Product Name', { written: 'fixed' }), text('ProductCode', 'Product Code', { written: 'fixed' }),
      field('double')('Quantity', 'Quantity', { digits: [10, 2], isNeeded: true }), money('UnitPrice', 'Sales Price'), money('ListPrice', 'List Price', { written: 'fixed' }), money('Subtotal', 'Subtotal', { written: 'fixed' }), money('TotalPrice', 'Total Price', { written: 'fixed' }), field('percent')('Discount', 'Discount', { digits: [3, 2] }), field('date')('ServiceDate', 'Date'), text('Description', 'Line Description', { length: 255 }), field('int')('SortOrder', 'Sort Order'), yes('HasSchedule', 'Has Schedule', { written: 'fixed' }), ...TIMES, text('Color__c', 'Color', { length: 40 }),
    ],
  },
  { name: 'OpportunityHistory', label: 'Opportunity History', prefix: '008', isOutsideUi: true, isFixed: true, fields: [ID, to('OpportunityId', 'Opportunity ID', ['Opportunity'], 'Opportunity'), text('StageName', 'Stage Name', { type: 'picklist' }), money('Amount', 'Amount'), field('percent')('Probability', 'Probability'), field('date')('CloseDate', 'Close Date'), money('PrevAmount', 'Previous Amount'), field('date')('PrevCloseDate', 'Previous Close Date'), time('CreatedDate', 'Created Date'), to('CreatedById', 'Created By ID', ['User'], 'CreatedBy'), time('SystemModstamp', 'System Modstamp')] },
  { name: 'LeadStatus', label: 'Lead Status Value', prefix: '01Q', isOutsideUi: true, isFixed: true, fields: [ID, text('MasterLabel', 'Master Label'), text('ApiName', 'API Name'), yes('IsDefault', 'Is Default'), yes('IsConverted', 'Is Converted'), field('int')('SortOrder', 'Sort Order')] },
  { name: 'TaskStatus', label: 'Task Status Value', prefix: '01T', isOutsideUi: true, isFixed: true, fields: [ID, text('MasterLabel', 'Master Label'), text('ApiName', 'API Name'), yes('IsDefault', 'Is Default'), yes('IsClosed', 'Is Closed'), field('int')('SortOrder', 'Sort Order')] },
  { name: 'AssignmentRule', label: 'Assignment Rule', prefix: '01R', isOutsideUi: true, isFixed: true, fields: [ID, text('Name', 'Name'), text('SobjectType', 'SObject Type'), yes('Active', 'Active'), ...TIMES] },
  {
    name: 'Event', label: 'Event', prefix: '00U',
    fields: [
      ID, text('Subject', 'Subject', { type: 'combobox', length: 255, choices: [['Call', 'Call'], ['Meeting', 'Meeting']] }), long('Description', 'Description'), text('Location', 'Location', { length: 255 }), { name: 'StartDateTime', label: 'Start Date Time', type: 'datetime' }, { name: 'EndDateTime', label: 'End Date Time', type: 'datetime' }, field('int')('DurationInMinutes', 'Duration'),
      { name: 'ActivityDateTime', label: 'Due Date Time', type: 'datetime' }, field('date')('ActivityDate', 'Due Date Only'), yes('IsAllDayEvent', 'All-Day Event'), yes('IsPrivate', 'Private'), choice('ShowAs', 'Show Time As', ['Busy', 'OutOfOffice', 'Free'], { usual: 'Busy', isStrict: true }), to('WhoId', 'Name ID', ['Contact', 'Lead'], 'Who'), to('WhatId', 'Related To ID', ['Case', 'Account', 'Opportunity', 'Campaign', 'Machine__c'], 'What'), OWNER, ...TIMES, text('Room__c', 'Room', { length: 80 }),
    ],
  },
  { name: 'ContentNote', label: 'Note', prefix: '069', fields: [ID, text('Title', 'Title', { length: 255, isNeeded: true }), field('base64')('Content', 'Content'), text('TextPreview', 'Text Preview', { length: 255, written: 'fixed' }), field('int')('ContentSize', 'Size', { written: 'fixed' }), text('FileType', 'File Type', { written: 'fixed' }), to('OwnerId', 'Owner ID', ['User'], 'Owner', { written: 'fixed' }), ...TIMES] },
  {
    name: 'AccountContactRelation', label: 'Account Contact Relationship', prefix: '07k',
    fields: [ID, to('AccountId', 'Account ID', ['Account'], 'Account', { isNeeded: true, written: 'once' }), to('ContactId', 'Contact ID', ['Contact'], 'Contact', { isNeeded: true, written: 'once' }), { name: 'Roles', label: 'Roles', type: 'multipicklist', length: 4_099, isStrict: true, choices: ['Business User', 'Decision Maker', 'Economic Buyer', 'Economic Decision Maker', 'Evaluator', 'Executive Sponsor', 'Influencer', 'Technical Buyer', 'Other'].map((role) => [role, role] as const) }, yes('IsActive', 'Active', { usual: true }), yes('IsDirect', 'Direct', { written: 'fixed' }), field('date')('StartDate', 'Relationship Start Date'), field('date')('EndDate', 'Relationship End Date'), ...TIMES],
  },
]

export const KINDS: readonly Kind[] = [
  {
    name: 'Case', label: 'Case', prefix: '500',
    forms: [{ id: '012000000000001AAA', name: 'Question', label: 'Question' }, { id: '012000000000002AAA', name: 'Return', label: 'Rückgabe', needs: { field: 'Serial_Number__c', says: 'A return needs the serial number.' } }],
    fields: [
      ID, ...MERGES('Case'), text('CaseNumber', 'Case Number', { length: 30, written: 'fixed' }), text('Subject', 'Subject', { length: 255 }), long('Description', 'Description'), choice('Status', 'Status', ['New', 'Working', 'Escalated', 'Closed'], { usual: 'New' }),
      choice('Priority', 'Priority', ['High', 'Medium', 'Low'], { usual: 'Medium' }), choice('Origin', 'Case Origin', ['Phone', 'Email', 'Web']), choice('Reason', 'Case Reason', ['Installation', 'Breakdown', 'Other']), choice('Type', 'Type', ['Mechanical', 'Electrical']),
      yes('IsClosed', 'Closed', { written: 'fixed' }), yes('IsEscalated', 'Escalated'), to('ContactId', 'Contact ID', ['Contact'], 'Contact'), to('AccountId', 'Account ID', ['Account'], 'Account'), to('ParentId', 'Parent Case ID', ['Case'], 'Parent'),
      to('OwnerId', 'Owner ID', ['User', 'Group'], 'Owner'), { name: 'RecordTypeId', label: 'Record Type ID', type: 'reference', to: ['RecordType'], way: 'RecordType' }, text('SuppliedEmail', 'Email Address', { type: 'email', length: 80 }), text('SuppliedName', 'Name', { length: 80 }), time('ClosedDate', 'Closed Date'), ...TIMES,
      choice('Contract_Level__c', 'Contract level', ['Gold', 'Silver', 'Ohne Vertrag'], { isStrict: true, help: 'What the customer pays for' }), text('Serial_Number__c', 'Serial number', { length: 255 }), money('Refund__c', 'Refund'), field('double')('Pages__c', 'Pages', { digits: [6, 0] }),
      field('date')('Due_Day__c', 'Due day'), field('datetime')('Visit__c', 'Visit'), { name: 'Machines__c', label: 'Machines', type: 'multipicklist', length: 4_099, choices: [['Printer', 'Drucker'], ['Scanner', 'Scanner'], ['Phone', 'Telefon']], isStrict: true }, yes('On_Site__c', 'On site'),
      to('Machine__c', 'Machine', ['Machine__c'], 'Machine__r'), money('Margin__c', 'Margin', { written: 'fixed' }),
    ],
  },
  { name: 'Contact', label: 'Contact', prefix: '003', fields: [ID, ...MERGES('Contact'), ...PERSON, to('AccountId', 'Account ID', ['Account'], 'Account'), OWNER, long('Description', 'Contact Description'), ...PLACE('Mailing'), yes('HasOptedOutOfEmail', 'Email Opt Out'), BOUNCED, choice('LeadSource', 'Lead Source', SOURCES), ...TIMES, choice('Language__c', 'Language', ['de', 'en'], { isStrict: true })] },
  { name: 'Account', label: 'Account', prefix: '001', fields: [ID, ...MERGES('Account'), text('Name', 'Account Name', { length: 255, isNeeded: true }), text('AccountNumber', 'Account Number', { length: 40 }), choice('Type', 'Account Type', ['Prospect', 'Customer', 'Partner']), choice('Industry', 'Industry', INDUSTRIES), text('Phone', 'Account Phone', { type: 'phone', length: 40 }), text('Website', 'Website', { type: 'url', length: 255 }), money('AnnualRevenue', 'Annual Revenue', { digits: [18, 0] }), field('int')('NumberOfEmployees', 'Employees'), to('ParentId', 'Parent Account ID', ['Account'], 'Parent'), OWNER, long('Description', 'Account Description'), ...PLACE('Billing'), ...TIMES, choice('Contract_Level__c', 'Contract level', ['Gold', 'Silver'], { isStrict: true })] },
  { name: 'Lead', label: 'Lead', prefix: '00Q', fields: [ID, ...MERGES('Lead'), ...PERSON, text('Company', 'Company', { length: 255, isNeeded: true }), choice('Status', 'Status', ['Open - Not Contacted', 'Working - Contacted', 'Closed - Converted', 'Closed - Not Converted'], { usual: 'Open - Not Contacted' }), choice('LeadSource', 'Lead Source', SOURCES), yes('IsConverted', 'Converted', { written: 'fixed' }), field('date')('ConvertedDate', 'Converted Date', { written: 'fixed' }), to('ConvertedAccountId', 'Converted Account ID', ['Account'], 'ConvertedAccount', { written: 'fixed' }), to('ConvertedContactId', 'Converted Contact ID', ['Contact'], 'ConvertedContact', { written: 'fixed' }), to('ConvertedOpportunityId', 'Converted Opportunity ID', ['Opportunity'], 'ConvertedOpportunity', { written: 'fixed' }), LEAD_OWNER, long('Description', 'Description'), yes('HasOptedOutOfEmail', 'Email Opt Out'), BOUNCED, ...TIMES, field('double')('Score__c', 'Score', { digits: [3, 0] })] },
  { name: 'Opportunity', label: 'Opportunity', prefix: '006', fields: [ID, text('Name', 'Name', { length: 120, isNeeded: true }), to('AccountId', 'Account ID', ['Account'], 'Account'), money('Amount', 'Amount'), choice('StageName', 'Stage', ['Prospecting', 'Negotiation', 'Closed Won', 'Closed Lost'], { isNeeded: true }), field('date')('CloseDate', 'Close Date', { isNeeded: true }), field('percent')('Probability', 'Probability (%)', { digits: [3, 0], usual: 10 }), yes('IsClosed', 'Closed', { written: 'fixed' }), yes('IsWon', 'Won', { written: 'fixed' }), OWNER, long('Description', 'Description'), to('Pricebook2Id', 'Price Book ID', ['Pricebook2'], 'Pricebook2'), to('CampaignId', 'Campaign ID', ['Campaign'], 'Campaign'), choice('Type', 'Opportunity Type', ['New Customer', 'Existing Customer']), text('NextStep', 'Next Step', { length: 255 }), choice('LeadSource', 'Lead Source', SOURCES), yes('HasOpportunityLineItem', 'Has Line Item', { written: 'fixed' }), ...TIMES, choice('Region__c', 'Region', ['North', 'South, coast', 'West'], { isStrict: true })] },
  { name: 'Task', label: 'Task', prefix: '00T', fields: [ID, text('Subject', 'Subject', { type: 'combobox', length: 255, choices: [['Call', 'Call'], ['Email', 'Email']] }), choice('Status', 'Status', ['Not Started', 'In Progress', 'Completed'], { usual: 'Not Started' }), choice('Priority', 'Priority', ['High', 'Normal', 'Low'], { usual: 'Normal' }), field('date')('ActivityDate', 'Due Date Only'), long('Description', 'Description'), to('WhoId', 'Name ID', ['Contact', 'Lead'], 'Who'), to('WhatId', 'Related To ID', ['Case', 'Account', 'Opportunity', 'Campaign', 'Machine__c'], 'What'), OWNER, yes('IsClosed', 'Closed', { written: 'fixed' }), { name: 'CompletedDateTime', label: 'Completed Date/Time', type: 'datetime', written: 'fixed' }, choice('TaskSubtype', 'Task Subtype', ['Task', 'Email', 'Call'], { usual: 'Task', isStrict: true, written: 'once' }), choice('CallType', 'Call Type', ['Internal', 'Inbound', 'Outbound'], { isStrict: true }), field('int')('CallDurationInSeconds', 'Call Duration'), text('CallDisposition', 'Call Result', { length: 255 }), ...TIMES, field('int')('Hours__c', 'Hours needed')] },
  ...SALES,
  { name: 'Machine__c', label: 'Machine', prefix: 'a01', fields: [ID, text('Name', 'Machine Name', { length: 80, isNeeded: true }), text('Place__c', 'Place', { length: 50 }), field('int')('Built__c', 'Built'), to('Account__c', 'Account', ['Account'], 'Account__r', { written: 'once' }), OWNER, ...TIMES] },
  { name: 'User', label: 'User', prefix: '005', fields: [ID, text('Name', 'Full Name', { written: 'fixed' }), text('Username', 'Username'), text('Email', 'Email', { type: 'email' }), text('Title', 'Title'), yes('IsActive', 'Active'), choice('UserType', 'User Type', ['Standard', 'AutomatedProcess'], { written: 'fixed' }), ...TIMES] },
  // whom an administrator lets see the setup, and nobody else
  { name: 'OrgWideEmailAddress', label: 'Organization-wide From Email Address', prefix: '0D2', isOutsideUi: true, isFixed: true, fields: [ID, text('Address', 'Email Address', { type: 'email' }), text('DisplayName', 'Display Name'), yes('IsAllowAllProfiles', 'Allow All Profiles')] },
  { name: 'Group', label: 'Group', prefix: '00G', isOutsideUi: true, fields: [ID, text('Name', 'Name'), text('DeveloperName', 'Developer Name'), choice('Type', 'Type', ['Queue', 'Regular'])] },
  { name: 'CaseComment', label: 'Case Comment', prefix: '00a', isOutsideUi: true, fields: [ID, to('ParentId', 'Parent ID', ['Case'], 'Parent', { isNeeded: true, written: 'once' }), yes('IsPublished', 'Published'), text('CommentBody', 'Body', { type: 'textarea', length: 4_000 }), ...TIMES] },
  {
    name: 'EmailMessage', label: 'Email Message', prefix: '02s',
    fields: [ID, to('ParentId', 'Case ID', ['Case'], 'Parent'), to('RelatedToId', 'Related To ID', ['Case', 'Account', 'Opportunity', 'Campaign', 'Machine__c'], 'RelatedTo'), text('Subject', 'Subject', { length: 3_000 }), long('TextBody', 'Text Body', 131_072), long('HtmlBody', 'HTML Body', 131_072), text('FromAddress', 'From Address', { type: 'email', length: 1_000 }), text('FromName', 'From Name', { length: 1_000 }), text('ToAddress', 'To Address', { length: 4_000 }), text('CcAddress', 'CC Address', { length: 4_000 }), { name: 'ToIds', label: 'To IDs', type: 'textarea', isLong: true, isList: true }, yes('Incoming', 'Is Incoming', { written: 'once' }), yes('HasAttachment', 'Has Attachment', { written: 'fixed' }), { name: 'Status', label: 'Status', type: 'picklist', choices: [['0', 'New'], ['1', 'Read'], ['2', 'Replied'], ['3', 'Sent'], ['4', 'Forwarded'], ['5', 'Draft']], usual: '5' }, { name: 'MessageDate', label: 'Message Date', type: 'datetime' }, to('FromId', 'From ID', ['Contact', 'Lead', 'User'], 'From', { written: 'once' }), text('MessageIdentifier', 'Message Identifier', { length: 255 }), ...TIMES],
  },
  { name: 'ContentDocument', label: 'Content Document', prefix: '069', fields: [ID, text('Title', 'Title', { length: 255 }), text('FileExtension', 'File Extension', { written: 'fixed' }), text('FileType', 'File Type', { written: 'fixed' }), field('int')('ContentSize', 'Size', { written: 'fixed' }), to('LatestPublishedVersionId', 'Latest Published Version ID', ['ContentVersion'], 'LatestPublishedVersion', { written: 'fixed' }), ...TIMES] },
  { name: 'ContentVersion', label: 'Content Version', prefix: '068', fields: [ID, to('ContentDocumentId', 'ContentDocument ID', ['ContentDocument'], 'ContentDocument', { written: 'once' }), text('Title', 'Title', { length: 255 }), text('PathOnClient', 'Path On Client', { length: 500, written: 'once' }), text('FileExtension', 'File Extension', { written: 'fixed' }), field('int')('ContentSize', 'Size', { written: 'fixed' }), { name: 'VersionData', label: 'Version Data', type: 'base64' }, yes('IsLatest', 'Is Latest', { written: 'fixed' }), to('FirstPublishLocationId', 'First Publish Location ID', ['Case', 'Account'], 'FirstPublishLocation', { written: 'once' }), ...TIMES] },
  { name: 'ContentDocumentLink', label: 'Content Document Link', prefix: '06A', fields: [ID, to('ContentDocumentId', 'ContentDocument ID', ['ContentDocument'], 'ContentDocument', { isNeeded: true }), to('LinkedEntityId', 'Linked Entity ID', ['Case', 'Account', 'Contact', 'Lead', 'Opportunity', 'Campaign', 'Machine__c', 'EmailTemplate', 'User'], 'LinkedEntity', { isNeeded: true }), choice('ShareType', 'Share Type', ['V', 'C', 'I'], { usual: 'V' }), choice('Visibility', 'Visibility', ['AllUsers', 'InternalUsers', 'SharedUsers'], { usual: 'AllUsers' }), time('SystemModstamp', 'System Modstamp')] },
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
export function described({ name, label, prefix, forms = [], isOutsideUi }: Kind, fields: readonly Field[], mayWrite: boolean): Record<string, unknown> {
  const usual = { recordTypeId: '012000000000000AAA', name: 'Master', developerName: 'Master', active: true, available: true, defaultRecordTypeMapping: forms.length === 0, master: true }
  return {
    name, label, labelPlural: `${label}s`, keyPrefix: prefix, custom: name.endsWith('__c'), queryable: true, retrieveable: true, searchable: true, createable: mayWrite, updateable: mayWrite, deletable: mayWrite, undeletable: mayWrite, deprecatedAndHidden: false, customSetting: false, associateEntityType: null, associateParentEntity: null, layoutable: isOutsideUi !== true || ['Group', 'CaseComment', 'RecordType'].includes(name),
    recordTypeInfos: [...forms.map((form, index) => ({ recordTypeId: form.id, name: form.label, developerName: form.name, active: true, available: true, defaultRecordTypeMapping: index === 0, master: false })), usual],
    fields: fields.map(({ name: own, label: title, type, length = 0, digits, choices = [], isStrict, isNeeded, written, help, usual: value, to: kinds = [], way, isLong }) => ({
      name: own, label: title, type, soapType: SOAP[type] ?? 'xsd:string', length, byteLength: length * 3, precision: digits ? digits[0] + digits[1] : 0, scale: digits?.[1] ?? 0, digits: 0,
      nillable: isNeeded !== true && type !== 'boolean' && type !== 'id', createable: mayWrite && written !== 'fixed', updateable: mayWrite && written === undefined, defaultedOnCreate: value !== undefined || own === 'OwnerId' || written === 'fixed',
      calculated: false, autoNumber: own === 'CaseNumber', custom: own.endsWith('__c'), filterable: isLong !== true && type !== 'base64' && type !== 'address', sortable: isLong !== true && type !== 'base64' && type !== 'address', groupable: isLong !== true && !UNGROUPED.has(type), aggregatable: isLong !== true && !['base64', 'address', 'boolean', 'multipicklist'].includes(type), caseSensitive: false, unique: false, externalId: false, encrypted: false, deprecatedAndHidden: false, htmlFormatted: false,
      restrictedPicklist: isStrict === true, picklistValues: choices.map(([one, words]) => ({ value: one, label: words, active: true, defaultValue: one === value, validFor: null })), referenceTo: kinds, relationshipName: way ?? null, inlineHelpText: help ?? null, defaultValue: value ?? null,
    })),
  }
}
