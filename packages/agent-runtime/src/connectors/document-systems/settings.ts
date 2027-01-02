/**
 * The settings of a connection of the kind `document_system` (KBS-8, docs/agents/document-systems.md): an account with which the sources of knowledge bases
 * read SharePoint, Google Drive, Confluence or Notion. It sees what nobody asks for by name, so no agent and no package can call it: only a source does,
 * which takes the rights of each document along. The secret is no part of them.
 */
import { z } from 'zod'
import { aboutSystem, SYSTEM_NAMES, type SystemName } from '../../knowledge-sources/document-system.ts'
import { addressSchema, AuthoritySchema, encryptionProblem, line, problemIn, TlsSchema } from '../settings.ts'

export const WAYS_INTO_SYSTEM = ['certificate', 'secret', 'machine', 'key', 'token'] as const
export type WayIntoSystem = (typeof WAYS_INTO_SYSTEM)[number]

/** How each system is signed in to. The first one is the usual one. */
export const WAYS_OF_SYSTEM: Readonly<Record<SystemName, readonly WayIntoSystem[]>> = {
  sharepoint: ['certificate', 'machine', 'secret'], google_drive: ['key'], confluence: ['token'], confluence_data_center: ['token'], notion: ['token'],
}

const EXAMPLE_SITE = 'https://example.sharepoint.com/sites/handbook'
export const MOST_SITES = 50
/** Microsoft gives each company one name below this one, and the token for a site goes there. */
const SHAREPOINT_HOST = /^[a-z0-9-]+\.sharepoint\.com$/i
const ATLASSIAN_HOST = /^[a-z0-9-]+\.atlassian\.net$/i

const signIn = z.union([z.enum(WAYS_INTO_SYSTEM), z.strictObject({ machine: z.strictObject({ identity: line.describe('The client id, when the machine has several identities.') }) })], {
  error: `Say how the Runtime signs in: ${WAYS_INTO_SYSTEM.join(', ')} or { machine: { identity: … } }.`,
})
export const wayIntoSystem = (given: z.infer<typeof signIn>): WayIntoSystem => (typeof given === 'string' ? given : 'machine')

const Settings = z.strictObject({
  system: z.enum(SYSTEM_NAMES, { error: `Write one of: ${SYSTEM_NAMES.join(', ')}.` }),
  /** Of SharePoint: the id or the name of the tenant, and the client id of the app. */
  tenant: line.optional(),
  client_id: line.optional(),
  /** Of SharePoint: nothing else is ever listed or read. A site below one of these is another site. */
  sites: z
    .array(addressSchema(EXAMPLE_SITE).refine((value) => !/[?"]|%22/.test(value), 'Leave out "?" and what comes after it.'))
    .min(1, `Name at least one site, such as "${EXAMPLE_SITE}".`)
    .max(MOST_SITES)
    .optional(),
  /** Of Confluence. */
  url: addressSchema('https://example.atlassian.net').refine((value) => !value.includes('?'), 'Leave out "?" and what comes after it.').optional(),
  /** Of Confluence: whose token it is, when it is the one of a person's account and not of a service account. */
  email: line.optional(),
  sign_in: signIn,
  tls: TlsSchema.optional(),
  ca: AuthoritySchema.optional(),
})

/** Which fields a system has beside `system` and `sign_in`. */
export const FIELDS_OF_SYSTEM: Record<SystemName, { needs: readonly string[]; may: readonly string[] }> = {
  sharepoint: { needs: ['sites'], may: ['tenant', 'client_id'] },
  google_drive: { needs: [], may: [] },
  confluence: { needs: ['url'], may: ['email'] },
  confluence_data_center: { needs: ['url'], may: ['tls', 'ca'] },
  notion: { needs: [], may: [] },
}
const EXAMPLES: Record<string, string> = { sites: `Name at least one site, such as "${EXAMPLE_SITE}".`, url: 'Write the address, such as "https://example.atlassian.net".' }

export const DocumentSystemSchema = Settings.superRefine((settings, ctx) => {
  const { system, sign_in: given, sites = [], url, tls } = settings
  const say = (path: string[], message: string) => ctx.addIssue({ code: 'custom', path, message })
  const [{ title }, ways] = [aboutSystem(system), WAYS_OF_SYSTEM[system]]
  const way = wayIntoSystem(given)
  if (!ways.includes(way)) say(['sign_in'], `${title} is not signed in to in this way. Write one of: ${ways.join(', ')}.`)
  const { needs, may } = FIELDS_OF_SYSTEM[system]
  for (const name of needs) if (settings[name as keyof typeof settings] === undefined) say([name], EXAMPLES[name]!)
  for (const name of ['tenant', 'client_id', 'sites', 'url', 'email', 'tls', 'ca'] as const) if (settings[name] !== undefined && !needs.includes(name) && !may.includes(name)) say([name], `Leave this out: ${title} has nothing of the kind.`)
  if (system === 'sharepoint') {
    for (const name of ['tenant', 'client_id'] as const) {
      if (way !== 'machine' && settings[name] === undefined) say([name], name === 'tenant' ? 'Write the id of the tenant, as Microsoft Entra shows it.' : 'Write the client id of the app, as Microsoft Entra shows it.')
      if (way === 'machine' && settings[name] !== undefined) say([name], 'The machine has an identity of its own. Leave this out, and name one of several with { machine: { identity: … } }.')
    }
    // one that is no address at all is told already
    const places = sites.map((site, at) => ({ site, at })).filter(({ site }) => URL.canParse(site))
    for (const { site, at } of places) {
      const { protocol, hostname } = new URL(site)
      if (protocol !== 'https:' || !SHAREPOINT_HOST.test(hostname)) say(['sites', String(at)], `This is not the address of a site. For example "${EXAMPLE_SITE}".`)
    }
    const known = places.map(({ site }) => siteOf(site))
    for (const [n, { at }] of places.entries()) if (known.indexOf(known[n]!) !== n) say(['sites', String(at)], 'This site stands here twice.')
  }
  if (url !== undefined && URL.canParse(url)) {
    const { protocol, hostname } = new URL(url)
    if (system === 'confluence' && (protocol !== 'https:' || !ATLASSIAN_HOST.test(hostname))) say(['url'], 'This is not the address of a Confluence in the cloud, such as "https://example.atlassian.net". One on machines of the company is "confluence_data_center".')
    const problem = system === 'confluence_data_center' ? encryptionProblem(url, tls) : null
    if (problem !== null) say(['url'], problem)
  }
})
export type DocumentSystemSettings = z.infer<typeof DocumentSystemSchema>

export const documentSystemProblem = (settings: unknown): string | null => problemIn(DocumentSystemSchema, settings)

/** One address for each site, whatever stands behind it: a library, a page, a "/" at the end. */
export function siteOf(address: string): string {
  const { origin, pathname } = new URL(address)
  const [first = '', name = ''] = pathname.split('/').filter((part) => part !== '')
  return (/^(sites|teams)$/i.test(first) && name !== '' ? `${origin}/${first.toLowerCase()}/${name}` : origin).toLowerCase()
}

/** Where its API begins: Confluence in the cloud always has "/wiki". */
export function baseOfConfluence({ system, url }: Pick<DocumentSystemSettings, 'system' | 'url'>): string {
  const { origin, pathname } = new URL(url!)
  return system === 'confluence' ? `${origin}/wiki` : `${origin}${pathname.replace(/\/+$/, '')}`
}
