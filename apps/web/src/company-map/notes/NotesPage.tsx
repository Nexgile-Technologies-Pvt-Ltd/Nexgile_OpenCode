/**
 * The notes and terms beside the company map, `/o/:orgSlug/map/notes` (CMP-6, docs/cloud/company-map-notes.md): what people wrote on databases and in Specs, and what became of each. Those that
 * somebody has to decide about stand first. What is looked for stands in the address, so a link leads to the same list.
 */
import { startOf } from '@nexgile/agent-spec/cut'
import { useEffect, useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { FileText } from 'lucide-react'
import { COMPANY_NOTE_LIMITS, COMPANY_NOTE_STATES, type CompanyNote, type CompanyNotes, type CompanyNoteState } from '@nexgile/platform-client'
import { NotRead } from '../../cloud/data/parts'
import { LINK } from '../../cloud/looks'
import { useRows } from '../../cloud/use-rows'
import { formatNumber } from '../../format'
import { SecondaryButton } from '../../pages/page-parts'
import { ListEmpty, ListSearch } from '../../settings/components/SettingsList'
import { usePeriodicRefresh } from '../../settings/components/use-periodic-refresh'
import { useSettled } from '../../settings/components/use-settled'
import { codeOf } from '../../shell/errors'
import { FeatureDisabledPage } from '../../shell/FlagGate'
import { flagsStore } from '../../shell/flags'
import { LoadingRows } from '../../shell/LoadingState'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { platform } from '../../shell/platform'
import { navigateShell, useShellSearch } from '../../shell/router'
import { ShellLink } from '../../shell/ShellLink'
import { entryPath, mapPath, notesPath, sourcesPath } from '../paths'
import { NoteActions, NoteState } from './NoteRow'
import { aboutWords, noteProblem, whereWords } from './words'

const REREAD_MS = 15_000
const CHOICE = 'inline-flex min-h-8 cursor-pointer items-center gap-1.5 rounded-full border border-border px-3 text-label-sm outline-none hover:bg-fill-hover focus-within:ring-2 focus-within:ring-accent has-[:checked]:border-accent has-[:checked]:bg-accent-tint has-[:checked]:font-medium has-[:checked]:text-accent pointer-coarse:min-h-11'

/** What the address asks for. Anything that it cannot mean is left out. */
export function askedIn(search: string): { state: CompanyNoteState | null; query: string; entry: string | null } {
  const params = new URLSearchParams(search)
  const [state, entry] = [params.get('state'), params.get('entry')]
  return {
    state: (COMPANY_NOTE_STATES as readonly (string | null)[]).includes(state) ? (state as CompanyNoteState) : null,
    query: startOf(params.get('query') ?? '', COMPANY_NOTE_LIMITS.queryChars), entry: entry !== null && /^[a-z]{1,20}\/[^\s/]{1,64}$/.test(entry) ? entry : null,
  }
}

export default function NotesPage() {
  const { t } = useTranslation()
  const { orgId, slug } = useCurrentOrg()
  const id = useId()
  const search = useShellSearch()
  const { state, query, entry } = askedIn(search)
  const [text, setText] = useState(query)
  const typed = useSettled(startOf(text.trim(), COMPANY_NOTE_LIMITS.queryChars), 250)
  const [counts, setCounts] = useState<CompanyNotes['counts'] | null>(null)
  const [isOff, setOff] = useState(false)
  const [said, setSaid] = useState('')
  const go = (next: { state?: CompanyNoteState | null; query?: string }) => navigateShell(notesPath(slug, { state, query, entry, ...next }), { replace: true })
  const latest = useRef(go)
  latest.current = go
  const known = useRef(query)
  useEffect(() => { if (typed !== known.current) { known.current = typed; latest.current({ query: typed }) } }, [typed])
  // somebody went back, or another link brought them here
  useEffect(() => { if (query !== known.current) { known.current = query; setText(query) } }, [query])
  const rows = useRows<CompanyNote>(JSON.stringify([orgId, state, query, entry]), async (page, signal) => {
    try {
      const answer = await platform.call('companyMapNotes.list', { params: { orgId }, query: { ...page, ...(state && { state }), ...(query && { query }), ...(entry && { entry }) } }, { signal })
      setCounts(answer.counts)
      return answer
    } catch (error) {
      if (codeOf(error) === 'feature_disabled') {
        setOff(true)
        void flagsStore.load(orgId)
      }
      throw error
    }
  }, ({ from, of }) => `${from} ${of}`)
  usePeriodicRefresh(() => { if (!rows.reading) rows.again() }, REREAD_MS)
  if (isOff) return <FeatureDisabledPage flag="cloud.company_map" />
  const { items } = rows
  const total = counts === null ? 0 : COMPANY_NOTE_STATES.reduce((sum, one) => sum + counts[one], 0)
  const isNothing = items?.length === 0 && !rows.isOther && state === null && query === '' && entry === null
  const changed = (next: CompanyNote | null, words: string | null) => { if (words !== null) setSaid(words); rows.again() }
  return (
    <div className="flex w-full min-w-0 flex-col gap-4 p-4 font-sans sm:px-6" data-notes-page={total}>
      <section aria-labelledby={`${id}-title`} className="@container flex min-w-0 flex-col gap-3 rounded-xl border border-border bg-raised p-3 sm:p-4">
        <p><ShellLink href={sourcesPath(slug)} className={`${LINK} inline-flex min-h-7 items-center text-label-sm pointer-coarse:min-h-11`} data-notes-back="">{t('companyMap.notes.back')}</ShellLink></p>
        {/* whether there is anything to search is known later: nothing that is read already moves when the field goes */}
        <div className="flex min-w-0 flex-wrap items-center justify-between gap-x-4 gap-y-3">
          <h2 id={`${id}-title`} className="flex items-center text-label-lg font-semibold sm:min-h-9">{t('companyMap.notes.title')}</h2>
          {!isNothing && <div className="flex min-w-0 flex-1 max-sm:order-last max-sm:basis-full lg:flex-none"><ListSearch label={t('companyMap.notes.search')} value={text} onChange={setText} /></div>}
          <p className="max-w-3xl basis-full text-label-sm text-secondary">{t('companyMap.notes.about')}</p>
        </div>
        {entry !== null && <p className="text-label-sm">{t('companyMap.notes.onlyEntry')} <ShellLink href={notesPath(slug, { state, query })} className={LINK} data-notes-of-all="">{t('companyMap.notes.showAll')}</ShellLink></p>}
        {counts !== null && !isNothing && (
          <fieldset className="m-0 flex min-w-0 flex-wrap gap-2 border-0 p-0">
            <legend className="sr-only">{t('companyMap.notes.filter')}</legend>
            {[null, ...COMPANY_NOTE_STATES].filter((one) => one === null || one === state || counts[one] > 0).map((one) => (
              <label key={one ?? 'all'} className={CHOICE}>
                <input type="radio" name={`${id}-state`} className="sr-only" checked={state === one} onChange={() => go({ state: one })} data-only={one ?? 'all'} />
                <span>{t(`companyMap.notes.only.${one ?? 'all'}`)}</span> <span className="tabular-nums">{formatNumber(one === null ? total : counts[one])}</span>
              </label>
            ))}
          </fieldset>
        )}
        <p role="status" data-press-result="" className="text-label-sm text-secondary empty:sr-only" data-note-said="">{said}</p>
        {rows.error !== null && <NotRead error={rows.error} reading={rows.reading} onRetry={rows.again} describe={noteProblem} />}
        {items === null && rows.error === null && <LoadingRows label={t('companyMap.notes.loading')} />}
        {items?.length === 0 && !rows.isOther && <ListEmpty icon={FileText} title={t(isNothing ? 'companyMap.notes.none.title' : 'companyMap.notes.none.found')}>{isNothing && t('companyMap.notes.none.about')}</ListEmpty>}
        {items !== null && items.length > 0 && (
          <ul role="list" aria-labelledby={`${id}-title`} aria-busy={rows.isOther || undefined} className={`flex min-w-0 flex-col divide-y divide-border border-t border-border ${rows.isOther ? 'opacity-60' : ''}`} data-note-list={items.length}>
            {items.map((note) => (
              <li key={`${note.from} ${note.of}`} className="flex min-w-0 flex-col gap-2 py-3" data-note={note.of} data-note-from={note.from}>
                <div className="flex min-w-0 flex-wrap items-start justify-between gap-x-4 gap-y-1.5">
                  <h3 dir="auto" className="min-w-0 text-label font-semibold wrap-anywhere">{aboutWords(note)}</h3>
                  <NoteState note={note} />
                </div>
                {note.text !== '' && <p dir="auto" className="text-label whitespace-pre-line wrap-anywhere">{note.text}</p>}
                <p className="text-label-sm text-secondary wrap-anywhere">{whereWords(t, note)}{note.why !== null && <> · <span data-note-why={note.why}>{t(`companyMap.notes.why.${note.why}`)}</span></>}</p>
                {note.entry !== null && (
                  <p className="text-label-sm wrap-anywhere" data-note-entry={`${note.entry.kind}/${note.entry.id}`}>
                    <span className="text-secondary">{t('companyMap.notes.inMap')}</span> <ShellLink href={entryPath(slug, note.entry)} dir="auto" className={`${LINK} wrap-anywhere`}>{note.entry.title}</ShellLink>
                    {(note.state === 'differs' || note.state === 'own') && note.entry.text !== null && <>: <q dir="auto">{note.entry.text}</q></>}
                  </p>
                )}
                <NoteActions note={note} client={platform} orgId={orgId} onChanged={changed} />
              </li>
            ))}
          </ul>
        )}
        {rows.moreError !== null && <NotRead error={rows.moreError} reading={rows.reading} onRetry={rows.more} describe={noteProblem} />}
        {rows.isMore && !rows.isOther && <SecondaryButton className="self-start" disabled={rows.reading} onClick={rows.more} data-more-notes="">{t('companyMap.notes.more')}</SecondaryButton>}
      </section>
    </div>
  )
}
