/** Mistakes in the map of several sources (CMP-2, #2434): things, their keys, links to them and the words of the company. */
import { swap, write, type Change, type Example } from './example.ts'

const CUSTOMER = 'ontology/things/customer.yaml'
const ORDER_LINE = 'ontology/things/order-line.yaml'
const PLANT = 'ontology/things/plant.yaml'
const TO_CUSTOMER = 'ontology/links/invoice-customer.yaml'
const ASK = 'ontology/reads/ask-company.yaml'
const WORD = 'ontology/words/customer.yaml'
const ERP = 'erp: { object: kna1, key: kunnr, zeros: none }'
const SUPPORT = 'support: { object: client, key: ref, only: digits, zeros: none, moved_to: new_ref, first_by: since, missing: { beside: 10, no_number: 30 } }'
const erp = (to: string): Change => swap(CUSTOMER, ERP, to)
const CONTRACTS = 'ontology/reads/find-contracts.yaml'
/** A search in the contracts that says of which customers each of them is. */
export const searchOf = (things: string, across: string): [Change, Change] => [
  write(CONTRACTS, `id: find-contracts
title: Find a contract
description: The parts of the contracts that say something about a question.
connection: contracts
call: { search: "\${input.question}", things: [${things}], across: [${across}], about: "\${input.customer}" }
input: { type: object, properties: { question: { type: string }, customer: { type: string, maxLength: 200 } }, required: [question] }
output:
  type: array
  items:
    type: object
    properties: { text: { type: string }, title: { type: string }, place: { type: string }, address: { type: string }, about: { type: array, items: { type: string } } }
    required: [text, title, address]
state: approved
source: { kind: person, ref: The head of sales }
owner: role:sales-head
valid: { from: 2027-01-01, until: null }
`),
  swap('connections.yaml', '  freight:\n', '  contracts:\n    kind: knowledge\n    title: Our contracts\n    base: contracts\n    access: person\n  freight:\n'),
]
/** A thing that lies in one source alone, and a number over it. */
const ENTRY = 'state: approved\nsource: { kind: person, ref: The head of sales }\nowner: role:sales-head\nvalid: { from: 2027-01-01, until: null }\n'
const BILL = `id: bill\ntitle: Bill\nin: { erp: { object: invoice, key: invoice_no } }\n${ENTRY}`
const BILLS = `id: bills\ntitle: Number of bills\nthing: bill\nformula: count()\nknown: { is: "12" }\n${ENTRY}`
const year = (id: string, title: string, begins: number): Change => write(`ontology/words/${id}.yaml`, `id: ${id}\ntitle: ${title}\ndescription: The twelve months by which we count.\nbusiness_year: { begins_in: ${begins} }\n${ENTRY}`)
const of = (code: string, name: string, at: Example['at'], ...changes: Example['changes']): Example => ({ code, name, base: 'one-customer', at, changes })

/** The same in the package with a match (#2511). */
const byName = (code: string, name: string, at: Example['at'], ...changes: Example['changes']): Example => ({ code, name, base: 'client-by-name', at, changes })
const MATCH = 'ontology/matches/callers-and-accounts.yaml'
const BRANCH = `id: branch
title: Branches
description: The branches of our own company.
table: branches
key: [id]
fields:
  id: { type: integer, title: Number, agents_may: [show, join] }
  name: { type: string, title: Name, agents_may: [show, join] }
  town: { type: string, title: Town, agents_may: [show, group, join] }
questions:
  connection: crm
  rows:
    - { who: role:sales-head, all: true }
state: approved
source: { kind: database, ref: crm, place: branches }
owner: role:sales-head
valid: { from: 2027-01-01, until: null }
`

export const MAP_EXAMPLES: readonly Example[] = [
  // a code of its own
  of('PART_ELSEWHERE', 'a-part-in-another-source', { file: CUSTOMER, path: 'in.erp.source' }, erp('erp: { source: support, object: kna1, key: kunnr, zeros: none }')),
  of('NO_KEY', 'yes-or-no-as-a-key', { file: CUSTOMER, path: 'in.crm.key' }, swap(CUSTOMER, 'key: account_no, strip: "C-", zeros: none', 'key: key_account')),
  of('KEYS_NOT_ALIKE', 'zeros-off-and-zeros-on', { file: CUSTOMER, path: 'in.erp.zeros' }, erp('erp: { object: kna1, key: kunnr, zeros: 10 }')),
  of('KEY_NOT_JOINED', 'a-key-that-may-not-join', { file: CUSTOMER, path: 'in.crm.key' }, swap('ontology/objects/account.yaml', 'agents_may: [show, join]', 'agents_may: [show]')),
  of('KEYS_NOT_ALIKE', 'a-new-number-that-is-a-day', { file: CUSTOMER, path: 'in.support.moved_to' }, swap(CUSTOMER, 'zeros: none, moved_to: new_ref', 'moved_to: since'), swap('ontology/objects/client.yaml', 'title: First asked, agents_may: [show, group]', 'title: First asked, agents_may: [show, join]')),
  of('KEY_NOT_JOINED', 'a-new-number-that-may-not-join', { file: CUSTOMER, path: 'in.support.moved_to' }, swap('ontology/objects/client.yaml', "twice.', agents_may: [show, join]", "twice.', agents_may: [show]")),
  byName('MATCH_ELSEWHERE', 'a-match-of-other-objects', { file: CUSTOMER, path: 'in.support.match' }, swap(MATCH, 'to: { object: account, changed: updated_on }', 'to: { object: branch }'), swap(MATCH, 'to: [company]', 'to: [name]'), write('ontology/objects/branch.yaml', BRANCH)),
  byName('MATCH_NOT_USED', 'a-name-that-may-not-join', { file: MATCH, path: 'compare[0].from[0]' }, swap('ontology/objects/caller.yaml', 'title: Name, agents_may: [show, join]', 'title: Name, agents_may: [show]')),
  byName('MATCH_NOT_USED', 'a-list-with-a-key-of-two-fields', { file: MATCH, path: 'from.object' }, swap('ontology/objects/caller.yaml', 'key: [id]', 'key: [id, town]')),
  byName('UNKNOWN_NAME', 'a-match-that-is-not-there', { file: CUSTOMER, path: 'in.support.match' }, swap(CUSTOMER, 'match: callers-and-accounts', 'match: callers-and-acounts')),
  byName('UNKNOWN_NAME', 'a-match-with-a-list-that-is-not-there', { file: MATCH, path: 'from.object' }, swap(MATCH, 'from: { object: caller, changed: changed_on }', 'from: { object: callers }'), swap(CUSTOMER, ', match: callers-and-accounts', '')),
  byName('UNKNOWN_OBJECT_FIELD', 'a-match-that-compares-no-field', { file: MATCH, path: 'compare[1].to[0]' }, swap(MATCH, 'from: [town], to: [town]', 'from: [town], to: [city]')),
  of('NO_FIRST_ROW', 'the-first-one-by-a-name', { file: CUSTOMER, path: 'in.support.first_by' }, swap(CUSTOMER, 'first_by: since', 'first_by: name')),
  of('NO_FIRST_ROW', 'the-first-one-by-a-day-that-nobody-may-use', { file: CUSTOMER, path: 'in.support.first_by' }, swap('ontology/objects/client.yaml', 'title: First asked, agents_may: [show, group]', 'title: First asked, agents_may: never')),
  of('FIELD_TWO_KINDS', 'a-name-that-is-a-number', { file: CUSTOMER, path: 'in.support' }, swap('ontology/objects/client.yaml', 'name: { type: string,', 'name: { type: integer,')),
  of('FIELD_TWO_KINDS', 'an-amount-with-the-tax-and-one-without-it', { file: CUSTOMER, path: 'in.support' }, swap('ontology/objects/client.yaml', '  happy: {', "  worth: { type: string, format: decimal, currency: EUR, tax: included, title: Worth, agents_may: [show] }\n  happy: {"), swap('ontology/objects/account.yaml', '  key_account: {', "  worth: { type: string, format: decimal, currency: EUR, tax: excluded, title: Worth, agents_may: [show] }\n  key_account: {")),
  of('FIELD_TWO_KINDS', 'a-weight-in-kilograms-and-one-in-tonnes', { file: CUSTOMER, path: 'in.support' }, swap('ontology/objects/client.yaml', '  happy: {', "  shipped: { type: string, format: decimal, unit: kg, title: Shipped, agents_may: [show] }\n  happy: {"), swap('ontology/objects/account.yaml', '  key_account: {', "  shipped: { type: string, format: decimal, unit: t, title: Shipped, agents_may: [show] }\n  key_account: {")),
  of('FIELD_UNDECIDED', 'a-field-of-two-sources', { file: CUSTOMER, path: 'leads' }, swap(CUSTOMER, 'name: crm, country', 'country')),
  of('LEADING_PART_NOT_ASKED', 'a-thing-without-the-source-that-leads', { file: ASK, path: 'call.things[0]' }, swap(ASK, 'connection: crm', 'connection: erp'), swap(ASK, 'across: [erp, support]', 'across: [support]')),
  of('SOURCE_NOT_NEEDED', 'a-source-in-which-nothing-is-asked', { file: ASK, path: 'call.across[2]' }, swap(ASK, 'across: [erp, support]', 'across: [erp, support, freight]')),
  of('SOURCE_NOT_LINKED', 'two-sources-with-nothing-between-them', { file: ASK, path: 'call.across[2]' }, swap(ASK, 'question: [invoice]', 'question: [invoice, depot]'), swap(ASK, 'across: [erp, support]', 'across: [erp, support, freight]')),
  of('NUMBER_NOT_ASKED', 'a-number-over-a-thing-that-no-read-names', { file: 'ontology/numbers/bills.yaml', path: 'thing' }, write('ontology/numbers/bills.yaml', BILLS), write('ontology/things/bill.yaml', BILL), swap('ontology/objects/invoice.yaml', 'column: INVNO, agents_may: [show]', 'column: INVNO, agents_may: [show, join]')),
  of('THING_NOT_IN_DOCUMENTS', 'a-document-about-a-line-of-an-order', { file: CONTRACTS, path: 'call.things[0]' }, ...searchOf('order-line', 'erp')),
  // more of them
  of('LEADING_PART_NOT_ASKED', 'a-search-without-the-source-of-the-customer', { file: CONTRACTS, path: 'call.things[0]' }, ...searchOf('customer', 'erp')),
  of('SOURCE_NOT_NEEDED', 'a-search-that-asks-one-source-too-many', { file: CONTRACTS, path: 'call.across[1]' }, ...searchOf('customer', 'crm, erp')),
  of('UNKNOWN_NAME', 'a-search-for-no-thing', { file: CONTRACTS, path: 'call.things[0]' }, ...searchOf('costumer', 'crm')),
  of('WRONG_CONNECTION', 'a-table-in-a-source-that-is-not-asked', { file: ASK, path: 'call.question[1]' }, swap(ASK, 'question: [invoice]', 'question: [invoice, parcel]')),
  of('TABLE_NOT_ASKED', 'a-part-of-which-nobody-says-who-sees-what', { file: ASK, path: 'call.things[0]' }, swap('ontology/objects/client.yaml', 'questions:\n  connection: support\n  rows:\n    - { who: role:sales-de, where: country == "DE" }\n    - { who: role:finance-lead, all: true }\n', '')),
  of('UNKNOWN_NAME', 'a-source-with-another-name', { file: ASK, path: 'call.across[1]' }, swap(ASK, 'across: [erp, support]', 'across: [erp, suport]')),
  of('UNKNOWN_NAME', 'a-thing-with-another-name', { file: ASK, path: 'call.things[0]' }, swap(ASK, 'things: [customer]', 'things: [customers]')),
  of('KEYS_NOT_ALIKE', 'two-lengths', { file: PLANT, path: 'in.freight.zeros' }, swap(PLANT, 'only: letters_and_digits, values: [{ from: HAMBURG, to: "1000" }, { from: LINZ, to: "2000" }]', 'zeros: 6')),
  of('KEYS_NOT_ALIKE', 'two-signs-between-the-fields', { file: ORDER_LINE, path: 'in.parcels.join' }, swap(ORDER_LINE, 'key: ref, after: "/", before: "(", strip_end: "!"', 'key: [ref, depot], join: "/"')),
  of('KEYS_NOT_ALIKE', 'a-number-for-a-key-of-two-fields', { file: ORDER_LINE, path: 'in.parcels.key' }, swap(ORDER_LINE, 'after: "/", before: "(", strip_end: "!"', 'only: digits')),
  of('KEYS_NOT_ALIKE', 'a-link-without-the-rule', { file: 'ontology/links/customer-plant.yaml', path: 'from.fields' }, swap('ontology/links/customer-plant.yaml', ', key_rule: { zeros: 4 }', '')),
  of('NO_KEY', 'a-point-in-time-as-a-key', { file: ORDER_LINE, path: 'in.parcels.key' }, swap(ORDER_LINE, 'key: ref, after: "/", before: "(", strip_end: "!"', 'key: sent_on'), swap('ontology/objects/parcel.yaml', 'format: date,', 'format: date-time,')),
  // a name that is not there
  of('UNKNOWN_NAME', 'a-source-that-is-not-there', { file: CUSTOMER, path: 'in.sap' }, erp('sap: { object: kna1, key: kunnr, zeros: none }'), swap(CUSTOMER, 'country: erp', 'country: sap')),
  of('UNKNOWN_NAME', 'an-object-that-is-not-there', { file: CUSTOMER, path: 'in.support.object' }, swap(CUSTOMER, 'object: client', 'object: clients')),
  of('UNKNOWN_OBJECT_FIELD', 'a-key-with-another-name', { file: CUSTOMER, path: 'in.erp.key' }, erp('erp: { object: kna1, key: kunr, zeros: none }')),
  of('UNKNOWN_OBJECT_FIELD', 'a-field-that-is-called-otherwise', { file: CUSTOMER, path: 'in.crm.fields.name' }, swap(CUSTOMER, 'name: account_name', 'name: acount_name')),
  of('UNKNOWN_OBJECT_FIELD', 'a-part-that-does-not-have-the-field', { file: CUSTOMER, path: 'leads.credit_limit' }, swap(CUSTOMER, 'name: crm, country', 'name: crm, credit_limit: support, country')),
  of('UNKNOWN_OBJECT_FIELD', 'a-field-that-no-part-has', { file: 'ontology/links/customer-plant.yaml', path: 'from.fields[0]' }, swap('ontology/links/customer-plant.yaml', 'fields: [delivering_plant]', 'fields: [plant]')),
  of('UNKNOWN_NAME', 'a-link-to-no-thing', { file: TO_CUSTOMER, path: 'to.thing' }, swap(TO_CUSTOMER, 'thing: customer', 'thing: costumer')),
  of('UNKNOWN_NAME', 'a-word-for-no-number', { file: 'ontology/words/turnover.yaml', path: 'stands_for.number' }, swap('ontology/words/turnover.yaml', 'number: turnover', 'number: turn-over'), swap('ontology/words/turnover.yaml', 'title: Turnover', 'title: Income')),
  of('UNKNOWN_OBJECT_FIELD', 'a-new-number-that-is-not-there', { file: CUSTOMER, path: 'in.support.moved_to' }, swap(CUSTOMER, 'moved_to: new_ref', 'moved_to: newref')),
  of('UNKNOWN_OBJECT_FIELD', 'a-first-day-that-is-not-there', { file: CUSTOMER, path: 'in.support.first_by' }, swap(CUSTOMER, 'first_by: since', 'first_by: sinse')),
  // the words
  of('SAME_WORD', 'a-word-of-two-things', { file: 'ontology/words/turnover.yaml', path: 'also[1]' }, swap('ontology/words/turnover.yaml', 'also: [revenue, sales]', 'also: [revenue, Client]')),
  of('SAME_WORD', 'a-word-that-does-not-say-what-it-is', { file: WORD, path: 'title' }, swap(WORD, 'stands_for: { thing: customer }\n', '')),
  of('wrong_value', 'a-word-to-use-and-not-to-use', { file: WORD, path: 'avoid[0]' }, swap(WORD, 'avoid: [account, debtor]', 'avoid: [Buyer, debtor]')),
  of('TWO_BUSINESS_YEARS', 'a-year-that-begins-in-two-months', { file: 'ontology/words/geschaeftsjahr.yaml', path: 'business_year.begins_in' }, year('geschaeftsjahr', 'Geschäftsjahr', 4)),
  // one file alone
  of('wrong_value', 'nobody-leads', { file: CUSTOMER, path: 'leading' }, swap(CUSTOMER, 'leading: crm\n', '')),
  of('wrong_value', 'a-leading-part-that-is-not-there', { file: CUSTOMER, path: 'leading' }, swap(CUSTOMER, 'leading: crm', 'leading: sales')),
  of('wrong_value', 'two-fields-and-nothing-between-them', { file: ORDER_LINE, path: 'in.erp.join' }, swap(ORDER_LINE, 'join: "-", ', '')),
  of('wrong_value', 'small-letters-after-capitals', { file: PLANT, path: 'in.freight.strip' }, swap(PLANT, 'capitals: true,', 'capitals: true, strip: depot,')),
  of('wrong_type', 'a-beginning-without-quotes', { file: CUSTOMER, path: 'in.crm.strip' }, swap(CUSTOMER, 'strip: "C-"', 'strip: 47')),
  of('wrong_value', 'a-value-that-never-comes', { file: PLANT, path: 'in.freight.values[1].from' }, swap(PLANT, 'from: LINZ', 'from: Linz')),
  of('unknown_field', 'a-rule-with-another-name', { file: CUSTOMER, path: 'in.crm.prefix' }, swap(CUSTOMER, 'strip: "C-"', 'prefix: "C-"')),
  of('wrong_value', 'one-object-twice', { file: CUSTOMER, path: 'in.clients' }, swap(CUSTOMER, SUPPORT, `${SUPPORT}\n  clients: { source: support, object: client, key: ref, only: digits, zeros: none }`)),
  of('wrong_value', 'a-rule-and-a-match', { file: CUSTOMER, path: 'in.support.only' }, swap(CUSTOMER, 'key: ref, only: digits, zeros: none, moved_to: new_ref, first_by: since', 'key: ref, only: digits, match: client-account')),
  of('wrong_value', 'a-new-number-and-a-match', { file: CUSTOMER, path: 'in.support.moved_to' }, swap(CUSTOMER, 'key: ref, only: digits, zeros: none, moved_to: new_ref, first_by: since', 'key: ref, moved_to: new_ref, match: client-account')),
  of('wrong_value', 'a-new-number-that-is-the-key', { file: CUSTOMER, path: 'in.support.moved_to' }, swap(CUSTOMER, 'moved_to: new_ref', 'moved_to: ref')),
  of('wrong_value', 'a-new-number-for-a-key-of-two-fields', { file: ORDER_LINE, path: 'in.erp.moved_to' }, swap(ORDER_LINE, 'key: [order_no, line_no], join: "-"', 'key: [order_no, line_no], moved_to: country, join: "-"')),
  of('wrong_value', 'a-leading-part-with-a-match', { file: CUSTOMER, path: 'in.crm.match' }, swap(CUSTOMER, 'key: account_no, strip: "C-", zeros: none', 'key: account_no, match: client-account')),
  of('missing', 'a-part-without-a-key', { file: CUSTOMER, path: 'in.support.key' }, swap(CUSTOMER, 'object: client, key: ref,', 'object: client,')),
  of('wrong_value', 'an-object-and-a-thing-on-one-side', { file: TO_CUSTOMER, path: 'to.thing' }, swap(TO_CUSTOMER, 'to: { thing: customer }', 'to: { object: kna1, thing: customer, fields: [kunnr] }')),
]
