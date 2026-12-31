/** What a CRM knows, for the next case of every agent of the area. Sent again it changes nothing (docs/agents/memory.md). */
import { Runtime } from '@nexgile/runtime'

const CRM = [
  { owner: { customer: 'cus-1001' }, kind: 'contact', text: 'Kim Example is the one to call', key: 'crm-8818', source: 'CRM' },
  { owner: { customer: 'cus-1002' }, kind: 'agreement', text: 'Deliveries go to the back door', key: 'crm-9001', source: 'CRM', at: new Date('2026-11-02') },
]

const finance = new Runtime().area('finance')
const sent = await finance.memory.put({ owner: { customer: 'cus-1001' }, kind: 'agreement', text: '30 days to pay', key: 'crm-8817', source: 'CRM' })
console.log(sent.is)

// all that has changed since yesterday, also thousands
for (const one of await finance.memory.putAll(CRM)) console.log(one.key, one.is, one.message ?? '')

// what is remembered about a customer
for await (const entry of finance.memory.entries({ owner: { customer: 'cus-1001' } })) console.log(entry.text, 'from', entry.source)

// a correction
const found = (await finance.memory.find('how many days to pay', { owner: { customer: 'cus-1001' } })).entries[0]
await finance.memory.change(found, { text: '14 days to pay' })
