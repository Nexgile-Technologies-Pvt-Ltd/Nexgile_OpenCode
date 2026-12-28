/**
 * Who is in the made-up Google Workspace (BAS-3, #1982): the people of the company, two mailboxes that nobody signs in to, a
 * group, two rooms and the service account of the app.
 */
import { BadCommand, numberOf, PEOPLE, type Person } from '../core.ts'

export interface Account {
  /** 21 digits, as Google numbers an account. */
  id: string
  name: string
  mail: string
  /** `mailbox`: an account of the company that belongs to no person, such as the invoices. Only the service account gets into it. */
  kind: 'person' | 'mailbox' | 'group' | 'room' | 'service'
  person: Person | null
  zone: string
  /** Of a group: the addresses in it. */
  members: readonly string[]
}

/** The company has three domains, as the made-up Microsoft 365. */
export const DOMAINS = ['fabrikam.test', 'acme.test', 'globex.test'] as const
/** Made up: they open nothing but these services. */
export const DEV_GOOGLE = {
  customer: 'C00madeup',
  domain: DOMAINS[0],
  project: 'fabrikam-agents',
  client: { clientId: '000000000000-made-up-nexgile-agents.apps.googleusercontent.com', clientSecret: 'made-up-google-secret' },
  serviceAccount: 'nexgile-agents@fabrikam-agents.iam.gserviceaccount.com',
  /** Signs the messages of Pub/Sub. */
  pushAccount: 'mail-push@fabrikam-agents.iam.gserviceaccount.com',
} as const

export const googleId = (of: string): string => `10${numberOf(`google/a/${of}`)}${numberOf(`google/b/${of}`)}7`
const account = (kind: Account['kind'], name: string, mail: string, more: Partial<Account> = {}): Account => ({ id: googleId(mail), name, mail, kind, person: null, zone: 'Europe/Berlin', members: [], ...more })

export const ROOMS = [
  { ...account('room', 'Berlin', 'c_berlin@resource.calendar.google.com'), capacity: 8 },
  { ...account('room', 'New York', 'c_new_york@resource.calendar.google.com', { zone: 'America/New_York' }), capacity: 4 },
] as const
export const SERVICE = account('service', 'nexgile-agents', DEV_GOOGLE.serviceAccount, { zone: 'UTC' })
export const ACCOUNTS: readonly Account[] = [
  ...PEOPLE.map(p => account('person', p.name, p.email, { person: p })),
  account('mailbox', 'Invoices', 'invoices@fabrikam.test'),
  account('mailbox', 'Service Desk', 'service-desk@fabrikam.test'),
  account('group', 'Accounting', 'accounting@fabrikam.test', { members: ['member@acme.test', 'editor@acme.test'] }),
  ...ROOMS,
  SERVICE,
]
/** By address, by number, or by the key of a person. */
export const accountOf = (value: unknown): Account | undefined => {
  const asked = typeof value === 'string' ? value.trim().toLowerCase() : ''
  return ACCOUNTS.find(a => a.mail === asked || a.id === asked || a.person?.key === asked)
}
export const inCompany = (a: Account): boolean => !a.person?.outside && a.kind !== 'service'
/** Whether an address belongs to a domain of the company, an account or not. */
export const ofCompany = (mail: string): boolean => DOMAINS.some(domain => mail.toLowerCase().endsWith(`@${domain}`))
/** For a command: a person by key, or any account by address. */
export function accountIn(value: unknown): Account {
  const found = accountOf(value)
  if (!found) throw new BadCommand(`there is no account ${JSON.stringify(String(value).slice(0, 80))}: there is ${ACCOUNTS.map(a => a.person?.key ?? a.mail).join(', ')}`)
  return found
}
