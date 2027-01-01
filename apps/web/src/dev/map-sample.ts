/**
 * Made-up entries for the graph of the company map (GRF-1), for `/dev/map` and its browser tests: a small example that somebody can read, and a company of
 * any size. Nothing here comes from a real company.
 */
import type { GraphEntry, GraphField, GraphKind } from '@nexgile/agent-ontology/graph'

type More = Partial<Omit<GraphEntry, 'kind' | 'id'>>
const entry = (kind: GraphKind, id: string, title: string, more: More = {}): GraphEntry => ({ kind, id, title, state: 'approved', sources: [], ...more })
const link = (id: string, title: string, from: string, to: string, more: More = {}): GraphEntry => entry('link', id, title, { from: `object/${from}`, to: `object/${to}`, many: 'many to one', ...more })
const fields = (...names: string[]): GraphField[] => names.map((title, i) => ({ name: title.toLowerCase().replaceAll(' ', '_'), title, type: 'text', ...(i === 0 && { isKey: true as const }), ...(/mail|phone|contact/i.test(title) && { isPersonal: true as const }) }))
const sales = { area: 'Sales', owner: 'role:sales-head' }
const finance = { area: 'Finance', owner: 'role:finance-head' }
const support = { area: 'Support', owner: 'role:support-head' }
const stock = { area: 'Stock', owner: 'role:stock-head' }

/** The example of the plan (#2424): a customer whom three sources know, and what belongs to them. */
export const EXAMPLE: readonly GraphEntry[] = [
  entry('thing', 'customer', 'Customer', { ...sales, parts: ['object/crm-account', 'object/erp-customer', 'object/support-client'], also: ['Client', 'Account'] }),
  entry('object', 'crm-account', 'Account', { ...sales, sources: ['CRM'], place: 'public.accounts', fields: fields('Account number', 'Name', 'Industry', 'Contact', 'Mail address') }),
  entry('object', 'erp-customer', 'Customer master', { ...finance, sources: ['ERP'], place: 'dbo.KNA1', fields: fields('Customer number', 'Name', 'City', 'Payment terms') }),
  entry('object', 'support-client', 'Client', { ...support, sources: ['Support'], place: 'helpdesk.clients', fields: fields('Reference', 'Name', 'Phone number') }),
  entry('object', 'order', 'Order', { ...sales, sources: ['ERP'], place: 'dbo.VBAK', fields: fields('Order number', 'Customer number', 'Ordered on', 'Net value', 'Currency', 'Status') }),
  entry('object', 'invoice', 'Invoice', { ...finance, sources: ['ERP'], place: 'dbo.VBRK', fields: fields('Invoice number', 'Order number', 'Customer number', 'Amount', 'Due on') }),
  entry('object', 'product', 'Product', { ...stock, sources: ['ERP'], place: 'dbo.MARA', fields: fields('Product number', 'Name', 'Group', 'Weight') }),
  entry('object', 'complaint', 'Complaint', { ...support, sources: ['Support'], place: 'helpdesk.tickets', fields: fields('Ticket number', 'Client reference', 'Opened on', 'Reason', 'State') }),
  entry('object', 'contract', 'Contract', { ...sales, state: 'draft', sources: ['CRM'], place: 'public.contracts', fields: fields('Contract number', 'Account number', 'Signed on', 'Ends on') }),
  entry('number', 'turnover', 'Turnover', { ...finance, sources: ['ERP'], unit: 'EUR', about: ['object/order'], also: ['Revenue', 'Sales'] }),
  entry('number', 'open-claims', 'Open claims', { ...support, state: 'draft', sources: ['Support'], about: ['object/complaint'] }),
  link('contains', 'contains', 'order', 'product', { ...sales, sources: ['ERP'], many: 'many to many' }),
  link('placed-by', 'was placed by', 'order', 'erp-customer', { ...sales, sources: ['ERP'] }),
  link('billed-as', 'is billed as', 'order', 'invoice', { ...finance, sources: ['ERP'] }),
  link('goes-to', 'goes to', 'invoice', 'erp-customer', { ...finance, sources: ['ERP'] }),
  link('from', 'comes from', 'complaint', 'support-client', { ...support, sources: ['Support'] }),
  link('signed-by', 'is signed by', 'contract', 'crm-account', { ...sales, state: 'draft', sources: ['CRM'], share: 0.93 }),
]

const NOUNS = ['Order', 'Invoice', 'Delivery', 'Product', 'Contract', 'Visit', 'Offer', 'Return', 'Payment', 'Warehouse', 'Supplier', 'Price list', 'Claim', 'Machine', 'Route', 'Batch', 'Campaign', 'Budget', 'Shift', 'Site']
const SIDES = ['', ' line', ' position', ' history', ' plan', ' note', ' group', ' type', ' check', ' archive']
const WORDS = ['belongs to', 'was made for', 'contains', 'is paid with', 'replaces', 'was delivered with', 'comes from', 'is checked by']
const PARTS = [sales, finance, support, stock, { area: 'Production', owner: 'role:production-head' }]
/** A company with so many entries, always the same one: a few large things, and most others belong to one of them. */
export function company(count: number): GraphEntry[] {
  let at = 20_270_101
  const next = (): number => (at = (at * 16_807) % 2_147_483_647) / 2_147_483_647
  const pick = <T>(from: readonly T[]): T => from[Math.floor(next() * from.length)]!
  const objects: string[] = []
  const all: GraphEntry[] = []
  for (let i = 0; i < count; i++) {
    const kind = objects.length < 4 ? 'object' : pick(['object', 'object', 'object', 'link', 'link', 'link', 'link', 'number', 'word'] as const)
    const near = (): string => objects[Math.floor(objects.length * next() ** 2.2)]!
    const more: More = { ...pick(PARTS), sources: [pick(['CRM', 'ERP', 'Support', 'Warehouse'])], state: next() < 0.82 ? 'approved' : next() < 0.8 ? 'draft' : 'outdated' }
    const id = `e${i}`
    if (kind === 'object') {
      all.push(entry('object', id, `${NOUNS[objects.length % NOUNS.length]}${SIDES[Math.floor(objects.length / NOUNS.length) % SIDES.length]}${objects.length >= 200 ? ` ${Math.floor(objects.length / 200) + 1}` : ''}`, { ...more, place: `dbo.T${i}`, fields: fields('Number', 'Name', 'Date', 'Value') }))
      objects.push(id)
      if (objects.length > 4) all.push(link(`${id}-of`, pick(WORDS), id, near(), more))
    } else if (kind === 'link') all.push(link(id, pick(WORDS), near(), near(), more))
    else all.push(entry(kind, id, `${kind === 'number' ? 'Number of' : 'Word for'} ${near()}`, { ...more, about: [`object/${near()}`], ...(kind === 'number' && { unit: 'pieces' }) }))
  }
  return all.slice(0, count)
}

/** So many things that nobody has given an area: two of five belong to one of twenty others, and the rest stand alone. */
export const withoutArea = (count: number): GraphEntry[] => Array.from({ length: count }, (_, i) => [
  entry('object', `t${i}`, `${NOUNS[i % NOUNS.length]} ${Math.floor(i / NOUNS.length) + 1}`, { sources: [i % 3 ? 'ERP' : 'CRM'] }),
  ...(i >= 20 && i % 5 < 2 ? [link(`t${i}-of`, WORDS[i % WORDS.length]!, `t${i}`, `t${i % 20}`)] : []),
]).flat()

/** What is hard to draw and to read. */
export const CORNERS: Readonly<Record<string, readonly GraphEntry[]>> = {
  none: [],
  one: [entry('object', 'only', 'Customer', { sources: ['CRM'] })],
  /** Sixty others at one thing. */
  star: [entry('object', 'middle', 'Customer', { sources: ['CRM'] }), ...Array.from({ length: 60 }, (_, i) => [entry('object', `o${i}`, `${NOUNS[i % NOUNS.length]} ${i + 1}`, { sources: [i % 2 ? 'ERP' : 'CRM'] }), link(`l${i}`, WORDS[i % WORDS.length]!, `o${i}`, 'middle')]).flat()],
  /** Two that no link joins with anything, of which one is spoken about, a word that speaks about nothing, and a way of four steps. */
  alone: [
    ...['Order', 'Delivery', 'Route', 'Driver', 'Parking space', 'Coffee machine'].map((title, i) => entry('object', `o${i}`, title, { sources: [i % 2 ? 'ERP' : 'CRM'] })), entry('number', 'per-route', 'Parcels per route', { about: ['object/o2'] }),
    entry('word', 'car-park', 'Car park', { about: ['object/o4'] }), entry('word', 'weather', 'Weather'), ...[0, 1, 2].map((i) => link(`l${i}`, 'leads to', `o${i}`, `o${i + 1}`, i === 1 ? { state: 'draft' } : {})),
  ],
  circle: [...['a', 'b', 'c', 'd', 'e', 'f'].map((id, i) => entry('object', id, NOUNS[i]!, { sources: ['ERP'] })), ...['ab', 'bc', 'cd', 'de', 'ef', 'fa'].map((id) => link(id, 'leads to', id[0]!, id[1]!))],
  /** Three links between the same two, one of them back, and one to itself. */
  twins: [entry('object', 'order', 'Order', { sources: ['ERP'] }), entry('object', 'customer', 'Customer', { sources: ['CRM'] }), entry('object', 'person', 'Employee', { sources: ['HR'] }), link('a', 'was placed by', 'order', 'customer'), link('b', 'is sent to', 'order', 'customer'), link('c', 'may change', 'customer', 'order', { state: 'draft' }), link('d', 'reports to', 'person', 'person'), link('e', 'takes care of', 'person', 'customer')],
  names: [
    entry('object', 'long', `The list of all ${'customers who have bought something and '.repeat(5)}come back`.slice(0, 200), { sources: ['A source whose name somebody has made much longer than anybody needs it'] }),
    entry('object', 'html', '<b>Kunden</b> & "Gäste" <img src=x onerror=alert(1)>', { sources: ['<i>CRM</i>'] }),
    entry('object', 'arabic', 'العملاء الذين اشتروا شيئًا في السنوات الثلاث الأخيرة من جميع الفروع', { sources: ['متجر'] }),
    entry('object', 'emoji', 'Größte Bäckereien 🥐🥨 für Übergrößen', { sources: ['ERP'] }),
    entry('object', 'unseen', 'Invoice\u202Ecivni', { sources: ['ERP'] }),
    link('w1', 'hat mit allen Übergrößen und Sonderwünschen <b>jemals</b> bestellt bei', 'html', 'emoji'), link('w2', 'ينتمي إلى', 'arabic', 'html'), link('w3', 'belongs to', 'long', 'arabic'), link('w4', 'is for', 'unseen', 'emoji'),
  ],
}
