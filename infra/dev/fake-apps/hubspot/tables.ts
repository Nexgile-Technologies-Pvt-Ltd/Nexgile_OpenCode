/**
 * What is in the made-up HubSpot at the beginning (CNX-8, #2016; ACT-7, #2141): the kinds of records with their properties, the pipelines, and which
 * kind can belong to which. Sources: `guide` at the end of `../hubspot.ts`. What HubSpot has beside this has no meaning for Nexgile, so it is left out.
 */
export const DEV_HUBSPOT = {
  clientId: 'made-up-hubspot-client',
  clientSecret: 'made-up-hubspot-client-secret',
  portal: 1234567,
  /** The property with which Nexgile finds what it made. An administrator makes it once. */
  mark: 'nexgile_attempt',
  scopes: [
    'oauth', ...['contacts', 'companies', 'deals', 'tickets'].flatMap(kind => [`crm.objects.${kind}.read`, `crm.objects.${kind}.write`]), 'crm.objects.owners.read', 'conversations.read', 'conversations.write', 'files.ui_hidden.read',
    ...['products', 'line_items', 'quotes'].flatMap(kind => [`crm.objects.${kind}.read`, `crm.objects.${kind}.write`]), 'tax_rates.read', 'marketing-email', 'crm.lists.read', 'crm.lists.write', 'sales-email-read', 'forms',
    'crm.schemas.contacts.write', 'crm.schemas.companies.write', 'crm.schemas.deals.write', 'crm.schemas.tickets.write',
    'marketing.campaigns.read', 'marketing.campaigns.write', 'marketing.campaigns.revenue.read', 'communication_preferences.statuses.batch.read', 'crm.objects.custom.read', 'crm.objects.custom.write', 'crm.schemas.custom.read', 'crm.objects.feedback_submission.read',
  ],
  /** "scopes that are not required to successfully install your app": an account without the plan for one of these does not give it. */
  larger: ['marketing.campaigns.read', 'marketing.campaigns.write', 'marketing.campaigns.revenue.read', 'communication_preferences.statuses.batch.read', 'crm.objects.custom.read', 'crm.objects.custom.write', 'crm.schemas.custom.read', 'crm.objects.feedback_submission.read'],
  lasts: 1800,
} as const

export interface Property {
  name: string
  label: string
  type: string
  fieldType: string
  description?: string
  options?: ReadonlyArray<readonly [value: string, label: string, hidden?: boolean]>
  group?: string
  own?: true
  calculated?: true
  hidden?: true
  unique?: true
  /** A rule that somebody has made in HubSpot: longer ones are refused. */
  most?: number
  createdAt?: string
}
const text = (name: string, label: string, more: Partial<Property> = {}): Property => ({ name, label, type: 'string', fieldType: 'text', ...more })
const number = (name: string, label: string, more: Partial<Property> = {}): Property => ({ name, label, type: 'number', fieldType: 'number', ...more })
const time = (name: string, label: string, more: Partial<Property> = {}): Property => ({ name, label, type: 'datetime', fieldType: 'date', ...more })
const choice = (name: string, label: string, options: Property['options'], more: Partial<Property> = {}): Property => ({ name, label, type: 'enumeration', fieldType: 'select', options, ...more })
const owner = (label: string): Property => ({ name: 'hubspot_owner_id', label, type: 'enumeration', fieldType: 'select' })
export const MARK = text(DEV_HUBSPOT.mark, 'Nexgile attempt', { own: true, unique: true })
const LEVEL = choice('contract_level', 'Contract level', [['gold', 'Gold'], ['silver', 'Silver'], ['none', 'Ohne Vertrag']], { own: true, description: 'What the customer pays for' })
const YES_NO = [['true', 'Yes'], ['false', 'No']] as const
export const CURRENCIES = [['EUR', 'EUR'], ['USD', 'USD'], ['JPY', 'JPY']] as const
const BILLED = choice('recurringbillingfrequency', 'Billing frequency', ['weekly', 'biweekly', 'monthly', 'quarterly', 'per_six_months', 'annually', 'per_two_years', 'per_three_years', 'per_four_years', 'per_five_years'].map(one => [one, one] as const))

export interface Stage { id: string; label: string; closed: boolean; probability: string; createdAt: string }
export interface Pipeline { id: string; label: string; stages: Stage[] }
/** `chosen`: the property with the stage, and the one with the pipeline. */
export const STAGED: Readonly<Record<string, { stage: string; pipeline: string }>> = { deals: { stage: 'dealstage', pipeline: 'pipeline' }, tickets: { stage: 'hs_pipeline_stage', pipeline: 'hs_pipeline' } }
const LONG_AGO = '2026-01-02T08:00:00.000Z'
const line = (id: string, label: string, stages: ReadonlyArray<readonly [id: string, label: string, closed: boolean, probability?: string]>): Pipeline => ({ id, label, stages: stages.map(([stage, name, closed, probability = '0.5']) => ({ id: stage, label: name, closed, probability, createdAt: LONG_AGO })) })
export const pipelines = (): Record<string, Pipeline[]> => ({
  deals: [line('default', 'Sales Pipeline', [['appointmentscheduled', 'Appointment Scheduled', false, '0.2'], ['contractsent', 'Contract Sent', false, '0.9'], ['closedwon', 'Closed Won', true, '1.0'], ['closedlost', 'Closed Lost', true, '0.0']])],
  tickets: [
    line('0', 'Support Pipeline', [['1', 'New', false], ['2', 'Waiting on contact', false], ['3', 'Waiting on us', false], ['4', 'Closed', true]]),
    line('7', 'Reklamationen', [['71', 'Neu', false], ['72', 'Erledigt', true]]),
  ],
})

const PROPERTIES: Readonly<Record<string, readonly Property[]>> = {
  contacts: [
    MARK, LEVEL, text('serial_numbers', 'Serial numbers', { own: true }),
    text('email', 'Email'), text('firstname', 'First Name'), text('lastname', 'Last Name'), text('phone', 'Phone Number', { fieldType: 'phonenumber' }), text('jobtitle', 'Job Title'),
    choice('lifecyclestage', 'Lifecycle Stage', [['lead', 'Lead'], ['opportunity', 'Opportunity'], ['customer', 'Customer']], { fieldType: 'radio' }), owner('Contact owner'),
    text('hs_email_optout', 'Unsubscribed from all email', { type: 'bool', fieldType: 'booleancheckbox', options: YES_NO, calculated: true }), text('hs_marketable_status', 'Marketing contact status', { type: 'enumeration', fieldType: 'select', options: [['true', 'Marketing contact'], ['false', 'Non-marketing contact']], calculated: true }),
    text('hs_email_hard_bounce_reason_enum', 'Email hard bounce reason', { calculated: true }), text('hs_merged_object_ids', 'Merged record IDs', { calculated: true }),
  ],
  companies: [MARK, LEVEL, text('name', 'Company name'), text('domain', 'Company Domain Name'), text('phone', 'Phone Number', { fieldType: 'phonenumber' }), text('city', 'City'), text('country', 'Country/Region'), text('description', 'Description', { fieldType: 'textarea' }), owner('Company owner')],
  deals: [
    MARK, { name: 'discount', label: 'Discount', type: 'number', fieldType: 'number', own: true },
    text('dealname', 'Deal Name'), { name: 'amount', label: 'Amount', type: 'number', fieldType: 'number' }, choice('dealstage', 'Deal Stage', [], { fieldType: 'radio' }), choice('pipeline', 'Pipeline', []),
    { name: 'closedate', label: 'Close Date', type: 'datetime', fieldType: 'date' }, text('description', 'Deal Description', { fieldType: 'textarea' }), owner('Deal owner'),
    choice('deal_currency_code', 'Currency', CURRENCIES),
  ],
  tickets: [
    MARK, LEVEL,
    choice('parts', 'Parts', [['paper', 'Paper'], ['ink', 'Ink'], ['roller', 'Walze']], { own: true, fieldType: 'checkbox' }),
    text('serial', 'Serial number', { own: true }),
    { name: 'printers', label: 'Number of printers', type: 'number', fieldType: 'number', own: true },
    { name: 'visit', label: 'Day of the visit', type: 'date', fieldType: 'date', own: true },
    { name: 'on_site', label: 'On site', type: 'bool', fieldType: 'booleancheckbox', options: [['true', 'Yes'], ['false', 'No']], own: true },
    { name: 'hours_open', label: 'Hours open', type: 'number', fieldType: 'calculation_equation', own: true, calculated: true },
    text('secret_word', 'Secret word', { own: true, hidden: true }),
    text('subject', 'Ticket name'), text('content', 'Ticket description', { fieldType: 'textarea' }), choice('hs_pipeline_stage', 'Ticket status', []), choice('hs_pipeline', 'Pipeline', []),
    choice('hs_ticket_priority', 'Priority', [['LOW', 'Low'], ['MEDIUM', 'Medium'], ['HIGH', 'High'], ['URGENT', 'Urgent']]), owner('Ticket owner'),
  ],
  notes: [text('hs_note_body', 'Note body', { fieldType: 'html' }), { name: 'hs_timestamp', label: 'Activity date', type: 'datetime', fieldType: 'date' }, owner('Activity assigned to')],
  products: [
    MARK, choice('kind_of_ware', 'Kind of ware', [['device', 'Device'], ['service', 'Service']], { own: true }),
    text('name', 'Name'), text('hs_sku', 'SKU'), text('description', 'Product description', { fieldType: 'textarea' }), number('price', 'Unit price'), number('hs_cost_of_goods_sold', 'Unit cost'), BILLED, text('hs_recurring_billing_period', 'Term'), text('hs_url', 'URL'),
  ],
  line_items: [
    MARK, text('name', 'Name'), text('hs_sku', 'SKU'), text('description', 'Description', { fieldType: 'textarea' }), number('hs_product_id', 'Product ID'), number('quantity', 'Quantity'), number('price', 'Unit price'), number('hs_discount_percentage', 'Discount percentage'), number('discount', 'Unit discount'),
    text('hs_tax_rate_group_id', 'Tax rate'), BILLED, text('hs_recurring_billing_period', 'Term'), choice('hs_line_item_currency_code', 'Currency', CURRENCIES), number('hs_position_on_quote', 'Position on quote'),
    number('amount', 'Net price', { calculated: true }), number('hs_tax_amount', 'Tax amount', { calculated: true }), number('hs_post_tax_amount', 'Net price after tax', { calculated: true }),
  ],
  quotes: [
    MARK, text('project', 'Project', { own: true }),
    text('hs_title', 'Quote name'), time('hs_expiration_date', 'Expiration date'), choice('hs_template_type', 'Template type', [['CPQ_QUOTE', 'CPQ quote'], ['CUSTOMIZABLE_QUOTE_TEMPLATE', 'Customizable']]), text('hs_cover_letter', 'Cover letter', { fieldType: 'html' }), text('hs_comments', 'Comments', { fieldType: 'html' }), text('hs_terms', 'Terms', { fieldType: 'html' }),
    choice('hs_acceptance_method', 'Acceptance method', [['clickwrap', 'Click to accept'], ['esignature', 'E-signature'], ['print_and_sign', 'Print and sign']]), number('hs_net_payment_terms', 'Net payment terms'), owner('Quote owner'),
    choice('hs_status', 'Quote status', ['DRAFT', 'PENDING_APPROVAL', 'APPROVED', 'REJECTED', 'APPROVAL_NOT_NEEDED', 'ACCEPTED'].map(one => [one, one] as const)),
    text('hs_quote_number', 'Quote number', { calculated: true }), choice('hs_currency', 'Currency', CURRENCIES), number('hs_quote_amount', 'Quote amount', { calculated: true }), text('hs_quote_link', 'Quote link', { calculated: true }), text('hs_pdf_download_link', 'Download link', { calculated: true }),
    { name: 'hs_locked', label: 'Locked', type: 'bool', fieldType: 'booleancheckbox', options: YES_NO, calculated: true },
  ],
  quote_templates: [text('hs_name', 'Name'), text('hs_type', 'Type')],
  calls: [text('hs_call_title', 'Call title'), text('hs_call_body', 'Call notes', { fieldType: 'html' }), time('hs_timestamp', 'Activity date'), owner('Activity assigned to'), choice('hs_call_direction', 'Call direction', [['INBOUND', 'Inbound'], ['OUTBOUND', 'Outbound']]), number('hs_call_duration', 'Call duration'), choice('hs_call_status', 'Call status', [['COMPLETED', 'Completed'], ['NO_ANSWER', 'No answer']])],
  meetings: [
    text('hs_meeting_title', 'Meeting name'), text('hs_meeting_body', 'Meeting description', { fieldType: 'html' }), time('hs_timestamp', 'Activity date'), owner('Activity assigned to'), time('hs_meeting_start_time', 'Meeting start time'), time('hs_meeting_end_time', 'Meeting end time'), text('hs_meeting_location', 'Meeting location'),
    choice('hs_meeting_outcome', 'Meeting outcome', [['SCHEDULED', 'Scheduled'], ['COMPLETED', 'Completed'], ['RESCHEDULED', 'Rescheduled'], ['NO_SHOW', 'No show'], ['CANCELED', 'Canceled']]),
  ],
  emails: [
    text('hs_email_subject', 'Email subject'), text('hs_email_html', 'Email body', { fieldType: 'html' }), text('hs_email_text', 'Text body', { fieldType: 'textarea' }), time('hs_timestamp', 'Activity date'), owner('Activity assigned to'), choice('hs_email_direction', 'Email direction', [['EMAIL', 'Email'], ['INCOMING_EMAIL', 'Incoming email'], ['FORWARDED_EMAIL', 'Forwarded email']]),
    choice('hs_email_status', 'Email send status', [['SENT', 'Sent'], ['BOUNCED', 'Bounced'], ['FAILED', 'Failed']]), text('hs_email_headers', 'Email headers'), text('hs_email_from_email', 'Email from address', { calculated: true }), text('hs_email_to_email', 'Email to address', { calculated: true }),
  ],
  tasks: [
    text('hs_task_subject', 'Task title'), text('hs_task_body', 'Task notes', { fieldType: 'html' }), time('hs_timestamp', 'Due date'), owner('Activity assigned to'), choice('hs_task_status', 'Task status', [['NOT_STARTED', 'Not started'], ['IN_PROGRESS', 'In progress'], ['COMPLETED', 'Completed']]),
    choice('hs_task_priority', 'Priority', [['LOW', 'Low'], ['MEDIUM', 'Medium'], ['HIGH', 'High']]), choice('hs_task_type', 'Task type', [['EMAIL', 'Email'], ['CALL', 'Call'], ['TODO', 'To-do']]),
  ],
  // Not documented under these names: the page of this kind lists no properties, and says that nobody can write them from outside
  feedback_submissions: [
    text('hs_survey_name', 'Survey name'), choice('hs_survey_type', 'Survey type', [['NPS', 'NPS'], ['CES', 'CES'], ['CSAT', 'CSAT'], ['CUSTOM', 'Custom']]), text('hs_survey_channel', 'Survey channel'), text('hs_value', 'Rating'), text('hs_sentiment', 'Sentiment'), text('hs_response_group', 'Response group'),
    text('hs_content', 'Response', { fieldType: 'textarea' }), time('hs_submission_timestamp', 'Submitted at'),
  ],
  machines: [
    MARK, text('serial', 'Serial number', { own: true, unique: true }), text('model', 'Model', { own: true }), number('running_hours', 'Running hours', { own: true }), { name: 'next_service', label: 'Next service', type: 'date', fieldType: 'date', own: true },
    choice('place', 'Place', [['north', 'Nord'], ['south', 'Süd']], { own: true }),
  ],
}

export interface Kind {
  name: string
  /** For the names of links and events. */
  one: string
  /** https://developers.hubspot.com/docs/api-reference/latest/crm/using-object-apis: the number of the kind, which can stand in place of its name. */
  number: string
  /** Whose right it needs: `crm.objects.<scope>.read`. */
  scope: string
  properties: Property[]
  /** What a search with words looks into. */
  searched: readonly string[]
  /** What a new record has to have. One of each group. */
  needed: readonly (readonly string[])[]
  /** One that the company has made. */
  own?: { title: string; about: string; shown: string }
}
const KINDS: ReadonlyArray<readonly [name: string, one: string, number: string, searched: readonly string[], needed: readonly (readonly string[])[], scope?: string]> = [
  ['contacts', 'contact', '0-1', ['firstname', 'lastname', 'email', 'phone'], [['email', 'firstname', 'lastname']]],
  ['companies', 'company', '0-2', ['phone', 'name', 'domain'], [['name', 'domain']]],
  ['deals', 'deal', '0-3', ['dealname', 'pipeline', 'dealstage', 'description'], [['dealname'], ['dealstage']]],
  ['tickets', 'ticket', '0-5', ['subject', 'content', 'hs_pipeline_stage'], [['subject'], ['hs_pipeline_stage']]],
  ['products', 'product', '0-7', ['name', 'description', 'price', 'hs_sku'], [['name']]],
  ['line_items', 'line_item', '0-8', ['name', 'description', 'hs_sku'], []],
  ['quotes', 'quote', '0-14', ['hs_title'], [['hs_title'], ['hs_expiration_date'], ['hs_template_type']]],
  ['quote_templates', 'quote_template', '0-64', ['hs_name'], [], 'quotes'],
  ['notes', 'note', '0-46', ['hs_note_body'], [['hs_timestamp']], 'contacts'],
  ['calls', 'call', '0-48', ['hs_call_title', 'hs_call_body'], [['hs_timestamp']], 'contacts'],
  ['meetings', 'meeting', '0-47', ['hs_meeting_title', 'hs_meeting_body'], [['hs_timestamp']], 'contacts'],
  ['emails', 'email', '0-49', ['hs_email_subject', 'hs_email_html', 'hs_email_text'], [['hs_timestamp'], ['hs_email_direction']], 'contacts'],
  ['tasks', 'task', '0-27', ['hs_task_subject', 'hs_task_body'], [['hs_timestamp']], 'contacts'],
  ['feedback_submissions', 'feedback_submission', '0-19', ['hs_content', 'hs_survey_name'], [], 'feedback_submission'],
]
/** The kinds, each with properties of its own, because people make and change some while a test runs. */
export const kinds = (): Map<string, Kind> => new Map([
  ...KINDS.map(([name, one, number, searched, needed, scope = name]): [string, Kind] => [name, { name, one, number, scope, searched, needed, properties: PROPERTIES[name]!.map(property => ({ ...property })) }]),
  ['machines', { name: 'machines', one: 'object', number: '2-3456789', scope: 'custom', searched: ['serial', 'model'], needed: [['serial']], properties: PROPERTIES.machines!.map(property => ({ ...property })), own: { title: 'Machine', about: 'What stands at the customer', shown: 'serial' } }],
])
/** Only a program of HubSpot itself makes and changes these. */
export const READ_ONLY = ['quote_templates', 'feedback_submissions']

/**
 * The number of the link between two kinds, from the first one to the second one. https://developers.hubspot.com/docs/api-reference/latest/crm/associations/associate-records/guide#association-type-id-values
 * For what a call, a meeting, an email, a task or a note is about, the way back has the number before.
 */
const ABOUT = Object.entries({ notes: { contacts: 202, companies: 190, deals: 214, tickets: 228 }, calls: { contacts: 194, companies: 182, deals: 206, tickets: 220 }, meetings: { contacts: 200, companies: 188, deals: 212, tickets: 226 }, emails: { contacts: 198, companies: 186, deals: 210, tickets: 224 }, tasks: { contacts: 204, companies: 192, deals: 216, tickets: 230 } })
const LINKS: Readonly<Record<string, number>> = {
  'contacts>companies': 1, 'companies>contacts': 2, 'deals>contacts': 3, 'contacts>deals': 4, 'deals>companies': 5, 'companies>deals': 6, 'contacts>tickets': 15, 'tickets>contacts': 16, 'deals>line_items': 19, 'line_items>deals': 20,
  'companies>tickets': 25, 'tickets>companies': 26, 'deals>tickets': 27, 'tickets>deals': 28, 'deals>quotes': 63, 'quotes>deals': 64, 'quotes>line_items': 67, 'line_items>quotes': 68, 'quotes>contacts': 69, 'contacts>quotes': 70, 'quotes>companies': 71, 'companies>quotes': 72,
  'quotes>quote_templates': 286, 'quote_templates>quotes': 285, 'feedback_submissions>contacts': 98, 'contacts>feedback_submissions': 97, 'feedback_submissions>companies': 928, 'companies>feedback_submissions': 927, 'feedback_submissions>deals': 984, 'deals>feedback_submissions': 983, 'feedback_submissions>tickets': 100, 'tickets>feedback_submissions': 99,
  ...Object.fromEntries(ABOUT.flatMap(([kind, others]) => Object.entries(others).flatMap(([other, id]) => [[`${kind}>${other}`, id], [`${other}>${kind}`, id - 1]]))),
}
export interface Label { category: 'HUBSPOT_DEFINED' | 'USER_DEFINED'; typeId: number; label: string | null }
/** Those with a name, HubSpot's and the company's. */
const LABELS: Readonly<Record<string, readonly Label[]>> = {
  'contacts>deals': [{ category: 'USER_DEFINED', typeId: 37, label: 'Decision maker' }, { category: 'USER_DEFINED', typeId: 39, label: 'Buchhaltung' }], 'deals>contacts': [{ category: 'USER_DEFINED', typeId: 36, label: 'Decision maker' }, { category: 'USER_DEFINED', typeId: 38, label: 'Buchhaltung' }],
  'quotes>contacts': [{ category: 'HUBSPOT_DEFINED', typeId: 702, label: 'contact_signer' }], 'contacts>quotes': [{ category: 'HUBSPOT_DEFINED', typeId: 701, label: 'contact_signer' }],
}
/** All ways in which two records of these kinds can belong together. The first one has no name, and holds for all of them. */
export function labelsBetween(from: Kind, to: Kind): Label[] {
  const number = LINKS[`${from.name}>${to.name}`]
  // Not documented: the numbers for a kind that the company has made. HubSpot gives them when somebody joins the kinds
  const usual: Label | null = number !== undefined ? { category: 'HUBSPOT_DEFINED', typeId: number, label: null } : from.own || to.own ? { category: 'USER_DEFINED', typeId: 1_000 + Number(from.number.split('-')[1]!.slice(-2)) + 100 * Number(to.number.split('-')[1]!.slice(-1)), label: null } : null
  return usual ? [usual, ...(LABELS[`${from.name}>${to.name}`] ?? [])] : []
}
export const wayBack = (from: Kind, to: Kind, one: Label): Label => labelsBetween(to, from)[labelsBetween(from, to).findIndex(({ category, typeId }) => category === one.category && typeId === one.typeId)]!

export interface Item { id: string; kind: string; values: Map<string, string>; createdAt: string; updatedAt: string; archived: boolean; links: Set<string>; past: Array<{ name: string; value: string | null; at: string }> }
/** In a list and in a text: `contacts/17`. */
export const keyOf = ({ kind, id }: Pick<Item, 'kind' | 'id'>): string => `${kind}/${id}`
export const changedName = (kind: string): string => (kind === 'contacts' ? 'lastmodifieddate' : 'hs_lastmodifieddate')

/** An error in the words of the API. */
export class No extends Error {
  constructor(readonly status: number, readonly category: string, message: string, readonly more: Record<string, unknown> = {}) {
    super(message)
  }
}
export const invalid = (message: string, code: string, propertyName?: string) => new No(400, 'VALIDATION_ERROR', message, { errors: [{ message, code, ...(propertyName !== undefined && { context: { propertyName: [propertyName] } }) }] })
export const notFound = () => new No(404, 'OBJECT_NOT_FOUND', 'Object not found. objectId are usually numeric.')
export const overLimit = (policy: 'DAILY' | 'TEN_SECONDLY_ROLLING' | 'SECONDLY') => new No(429, 'RATE_LIMITS', `You have reached your ${policy.toLowerCase()} limit.`, { errorType: 'RATE_LIMIT', policyName: policy })
