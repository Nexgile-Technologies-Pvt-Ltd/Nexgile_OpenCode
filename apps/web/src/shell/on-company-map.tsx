/**
 * What the company map says of a note on a database and of a term of Specs, on their own pages (CMP-6, docs/cloud/company-map-notes.md). Its code and its texts are fetched when there is something
 * to say: most pages have nothing of it, and with the switch off none has.
 */
import { Suspense } from 'react'
import { lazyPart } from '@nexgile/ui/lazy-part'
import type { OnCompanyMap } from '@nexgile/platform-client'
import { i18n } from '@nexgile/shared/i18n'
import { withMapStrings } from '../app-strings'
import type { NotesClient } from '../company-map/notes/words'
import { useSetFlag } from './flags'

const load = withMapStrings(i18n, () => import('../company-map/notes/BesideText'))
const Quiet = lazyPart(load, { isQuiet: true })
const Told = lazyPart(load)

/** What became of it there, and where its text is changed. */
export function OnMap({ map, orgSlug }: { map: OnCompanyMap; orgSlug: string }) {
  return <Suspense fallback={null}><Quiet show="state" map={map} orgSlug={orgSlug} /></Suspense>
}
/** In the form of a text that is changed in the map. Without it nobody would know why they can't write there. */
export function InMapNotice({ map, orgSlug, id }: { map: OnCompanyMap; orgSlug: string; id?: string }) {
  return <Suspense fallback={null}><Told show="change-there" id={id} map={map} orgSlug={orgSlug} /></Suspense>
}
/** "The company map knows this word already", while somebody writes about it. */
export function KnownWord({ client, orgId, orgSlug, word, className }: { client: NotesClient; orgId: string; orgSlug: string; word: string; className?: string }) {
  const isOn = useSetFlag('cloud.company_map', orgId)
  return isOn ? <Suspense fallback={null}><Quiet show="known" client={client} orgId={orgId} orgSlug={orgSlug} word={word} className={className} /></Suspense> : null
}
