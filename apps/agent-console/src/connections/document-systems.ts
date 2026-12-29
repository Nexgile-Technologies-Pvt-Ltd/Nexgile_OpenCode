/**
 * An account with which knowledge bases read SharePoint, Google Drive, Confluence or Notion (KBS-8, #2001): what each field and each way to sign in is called there,
 * what somebody does over there first, and how one of several identities of a machine stands in the settings. A test holds all of it beside the schema of the settings
 * (`scripts/__tests__/document-system-page.test.ts`). Pure.
 */
import { type Form, linesOf } from '../http-services/form.ts'
import type { Held } from '../http-services/pages/use-edit.tsx'
import { type FormWords, OF_SERVICE, type Words } from '../http-services/words.ts'
import type { TextKey } from '../i18n/index.ts'
import { systemCalled } from '../knowledge/systems.ts'

export const MACHINE = 'machine'

/** One line for each card: what of this system can be read. */
const MORE: Readonly<Record<string, TextKey>> = {
  sharepoint: 'connect.documents.more.sharepoint', google_drive: 'connect.documents.more.google_drive', confluence: 'connect.documents.more.confluence',
  confluence_data_center: 'connect.documents.more.confluence_data_center', notion: 'connect.documents.more.notion',
}
export const moreOf = (system: string): TextKey | null => (Object.hasOwn(MORE, system) ? MORE[system]! : null)

const words = (label: TextKey, hint: TextKey | null = null): Words => ({ label, hint })
interface OfSystem {
  fields?: Readonly<Record<string, Words>>
  ways: Readonly<Record<string, Words>>
  parts?: Readonly<Record<string, Words>>
}
const SYSTEM = words('connect.documents.system')
const OF_SYSTEMS: Readonly<Record<string, OfSystem>> = {
  sharepoint: {
    fields: {
      sites: words('connect.field.sites', 'connect.documents.sites.hint'),
      client_id: words('connect.field.application', 'connect.documents.application.hint'),
      identity: words('connect.documents.identity', 'connect.documents.identity.hint'),
    },
    ways: {
      certificate: words('connect.way.certificate', 'connect.documents.way.certificate.more'),
      machine: words('connect.documents.way.machine', 'connect.documents.way.machine.more'),
      secret: words('connect.part.secret', 'connect.documents.way.secret.more'),
    },
    parts: { certificate: words('connect.part.certificate', 'connect.documents.part.certificate.hint') },
  },
  google_drive: {
    ways: { key: words('connect.documents.way.key', 'connect.documents.way.key.more') },
    parts: { key: words('connect.documents.part.key', 'connect.documents.part.key.hint') },
  },
  confluence: {
    fields: {
      url: words('connect.field.url', 'connect.documents.url.cloud.hint'),
      email: words('connect.documents.email', 'connect.documents.email.hint'),
    },
    ways: { token: words('connect.documents.way.token.cloud', 'connect.documents.way.token.cloud.more') },
    parts: { organisation_key: words('connect.documents.part.organisation_key', 'connect.documents.part.organisation_key.hint') },
  },
  confluence_data_center: {
    fields: { url: words('connect.field.url', 'connect.documents.url.own.hint') },
    ways: { token: words('connect.documents.way.token.own', 'connect.documents.way.token.own.more') },
  },
  notion: { ways: { token: words('connect.documents.way.token.notion', 'connect.documents.way.token.notion.more') } },
}

/** The words of one system. What it has none for is called as in the form of a service. */
export function wordsOfDocuments(system: string): FormWords {
  const own = Object.hasOwn(OF_SYSTEMS, system) ? OF_SYSTEMS[system] : undefined
  const from = (all: Readonly<Record<string, Words>> | undefined, name: string): Words | undefined => (all && Object.hasOwn(all, name) ? all[name] : undefined)
  // a machine with several identities has its field inside the way, as the settings write it
  const last = (place: string): string => place.slice(place.lastIndexOf('.') + 1)
  return {
    way: (way) => from(own?.ways, way) ?? OF_SERVICE.way(way),
    field: (place) => (place === 'system' ? SYSTEM : (from(own?.fields, last(place)) ?? OF_SERVICE.field(place))),
    part: (part) => from(own?.parts, part.name) ?? OF_SERVICE.part(part),
    // nothing here is so rare that somebody should have to look for it
    stands: () => 'first',
  }
}

/** What an administrator of the system does there first, one step after the other. The names of rights are those that stand on the pages of the vendor. */
const OF_SHAREPOINT = ['connect.documents.do.sharepoint.permissions', 'connect.documents.do.sharepoint.site', 'connect.documents.do.sharepoint.company'] as const
const STEPS: Readonly<Record<string, readonly TextKey[] | Readonly<Record<string, readonly TextKey[]>>>> = {
  // who the app is, differs by the way
  sharepoint: {
    certificate: ['connect.documents.do.sharepoint.certificate', ...OF_SHAREPOINT],
    secret: ['connect.documents.do.sharepoint.secret', ...OF_SHAREPOINT],
    machine: ['connect.documents.do.sharepoint.machine', ...OF_SHAREPOINT],
  },
  google_drive: ['connect.documents.do.google_drive.account', 'connect.documents.do.google_drive.drive', 'connect.documents.do.google_drive.groups', 'connect.documents.do.google_drive.company'],
  confluence: ['connect.documents.do.confluence.account', 'connect.documents.do.confluence.token', 'connect.documents.do.confluence.hidden'],
  confluence_data_center: ['connect.documents.do.confluence_data_center.user', 'connect.documents.do.confluence_data_center.token'],
  notion: ['connect.documents.do.notion.connection', 'connect.documents.do.notion.pages', 'connect.documents.do.notion.rights'],
}
export function stepsOf(system: string, way: string): readonly TextKey[] {
  const steps = Object.hasOwn(STEPS, system) ? STEPS[system]! : []
  if ('length' in steps) return steps as readonly TextKey[]
  return Object.hasOwn(steps, way) ? steps[way]! : []
}

/** `{ machine: { identity: … } }` in the settings, and a way with a field on the page. */
export const formOfDocuments = <F extends Form>(form: F): F => ({
  ...form,
  asWritten({ identity, ...settings }) {
    return settings.sign_in === MACHINE && identity !== undefined ? { ...settings, sign_in: { [MACHINE]: { identity } } } : settings
  },
  asTyped({ sign_in: signIn, ...settings }) {
    return typeof signIn === 'object' && signIn !== null && MACHINE in signIn ? { ...settings, sign_in: MACHINE, ...(signIn[MACHINE] as { identity?: string }) } : { ...settings, sign_in: signIn }
  },
})

/** One address for each site, whatever stands behind it: a library, a page, a "/" at the end. The Runtime compares them in the same way. */
export function siteOf(address: string): string {
  if (!URL.canParse(address)) return address
  const { origin, pathname } = new URL(address)
  const [first = '', name = ''] = pathname.split('/').filter((part) => part !== '')
  return (/^(sites|teams)$/i.test(first) && name !== '' ? `${origin}/${first.toLowerCase()}/${name}` : origin).toLowerCase()
}
/** A site more needs another administrator, and one less does not. */
export function hasMoreSites(before: string | undefined, now: string | undefined): boolean {
  const known = new Set(linesOf(before).map(siteOf))
  return linesOf(now).some((site) => !known.has(siteOf(site)))
}

/** Its settings for whoever only reads them, with the name of the system. */
export const shownSystem = <H extends Pick<Held, 'settings' | 'test'>>(held: H): H => ({ ...held, settings: { ...held.settings, system: systemCalled(String(held.settings.system)).title } })
