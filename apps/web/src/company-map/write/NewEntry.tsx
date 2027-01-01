/** A new entry, written by hand (CMP-4): which kind it is, its form, and who is responsible. What is written stays in the tab until it is saved. */
import { useEffect, useId, useRef, useState } from 'react'
import { COMPANY_MAP_KINDS, COMPANY_MAP_LIMITS, type CompanyMapEntry, type CompanyMapKind } from '@nexgile/platform-client'
import { sessionStore } from '../../shell/session'
import { ShellLink } from '../../shell/ShellLink'
import type { StudioClient } from '../../studio/home-store'
import { CARD, SECTION_TITLE } from '../../studio/layout'
import { usePress } from '../../studio/meanwhile'
import { useOnce } from '../../studio/once'
import { entryName, kindWord } from '../../studio/ontology/entry-words'
import { useMapText } from '../../studio/ontology/map-text'
import { conflictOf, mapProblem } from '../../studio/ontology/map-words'
import type { MapKey } from '../../studio/ontology/map-entry'
import { isChosenOwner, OwnerChoice, ownerOf, type ChosenOwner } from '../../studio/ontology/OwnerChoice'
import { KIND_ICON, LINK, Problem } from '../../studio/ontology/parts'
import { INPUT, Labelled, type Fields } from '../../studio/ontology/questions/form-parts'
import { isGroup, isText, keepUnsent, unsentOf } from '../../studio/unsent'
import type { CompanyMapCalls } from '../map'
import type { BeginTable } from '../place'
import { EntryForm, type EntryFormProps, type Writing } from './EntryForm'
import { bodyOf, newPlace, startOf } from './new'

/** What most people come to write first. */
const ORDER = ['number', 'word', 'thing', 'link', 'match', 'object', 'rule', 'example', 'read', 'action'] as const satisfies readonly CompanyMapKind[]
if (ORDER.length !== COMPANY_MAP_KINDS.length) throw new Error('Each kind of the company map has its place in this list.')

/** `source`: of an object, the source whose table it is. */
interface Kept { writing: Writing | null; owner: ChosenOwner; area: string; source: string }
const isWriting = (kept: unknown): kept is Writing => isGroup(kept) && isGroup(kept.content) && (kept.text === null || isText(kept.text))
const isKept = (kept: unknown): kept is Kept => isGroup(kept) && (kept.writing === null || isWriting(kept.writing)) && isChosenOwner(kept.owner) && isText(kept.area) && isText(kept.source)

/** Which of them it is, each with a sentence. */
export function ChooseKind({ hrefOf, without }: { hrefOf(kind: CompanyMapKind): string; without?: CompanyMapKind | null }) {
  const t = useMapText()
  const id = useId()
  // whoever came by the button "New entry" goes on here, and not behind the whole list. Whoever opened the address stays at the top of the page
  const heading = useRef<HTMLHeadingElement>(null)
  useEffect(() => { if (document.activeElement?.closest('a')?.href === window.location.href) heading.current?.focus() }, [])
  return (
    <section aria-labelledby={id} className="min-w-0 p-4" data-choose-kind="">
      <div className={CARD}>
        <h2 id={id} ref={heading} tabIndex={-1} className={SECTION_TITLE}>{t('companyMap.write.choose')}</h2>
        <ul role="list" className="grid min-w-0 gap-2 sm:grid-cols-2">
          {ORDER.filter((kind) => kind !== without).map((kind) => {
            const Icon = KIND_ICON[kind]
            return (
              <li key={kind} className="min-w-0">
                <ShellLink href={hrefOf(kind)} className="flex h-full min-w-0 items-start gap-3 rounded-lg border border-border bg-background p-3 hover:bg-fill-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent" data-make={kind}>
                  <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-sunken text-secondary">{Icon && <Icon aria-hidden="true" className="size-4" />}</span>
                  <span className="flex min-w-0 flex-col gap-0.5">
                    <span className="text-label font-semibold">{kindWord(t, kind)}</span>
                    <span className="text-label-sm text-secondary wrap-anywhere">{t(`companyMap.write.about.${kind}`)}</span>
                  </span>
                </ShellLink>
              </li>
            )
          })}
        </ul>
      </div>
    </section>
  )
}

export interface NewEntryProps extends Pick<EntryFormProps, 'words'> {
  kind: CompanyMapKind
  /** Of an object: the table that it begins with. What was written before for another one stays there. */
  begin?: BeginTable | undefined
  calls: Pick<CompanyMapCalls, 'name' | 'get' | 'list' | 'tryIt' | 'create'>
  client: StudioClient
  orgId: string
  /** Roles and parts of the company that other entries have. */
  roles: readonly string[]
  areas: readonly string[]
  /** The keys of the sources that the map knows. */
  sources: readonly string[]
  /** The person is alone, and so may approve what they wrote. */
  mayApprove: boolean
  /** What the form begins with, where somebody has said a part of it already. */
  begins?: Fields | null
  hrefOf(key: MapKey): string
  onMade(entry: CompanyMapEntry, approve: boolean): void
  onCancel(): void
}

export function NewEntry(props: NewEntryProps) {
  const t = useMapText()
  const id = useId()
  return (
    <section aria-labelledby={id} className="min-w-0 p-4" data-new-entry={props.kind}>
      <div className={CARD}>
        <h2 id={id} className={SECTION_TITLE}>{t('companyMap.write.newOf', { kind: kindWord(t, props.kind) })}</h2>
        <NewEntryForm {...props} />
      </div>
    </section>
  )
}

/** The same without its frame, for a dialog. */
export function NewEntryForm({ kind, calls, client, orgId, roles, areas, sources, mayApprove, begin, begins = null, words, hrefOf, onMade, onCancel }: NewEntryProps) {
  const t = useMapText()
  const id = useId()
  const place = `${newPlace(calls.name, kind)}${begin ? `.${begin.source}.${begin.table}` : ''}`
  const me = sessionStore.snapshot().session?.user
  const none: Kept = { writing: null, owner: { to: 'person', role: '', person: me?.id ?? '' }, area: '', source: begin?.source ?? '' }
  const [start] = useState<Fields>(() => ({ ...startOf(kind), ...(begin && { table: begin.table }), ...begins }))
  const [kept, setKept] = useState<Kept>(() => unsentOf(place, isKept) ?? none)
  const [ownerProblem, setOwnerProblem] = useState<string | null>(null)
  const [error, setError] = useState<unknown>(null)
  const [sending, setSending] = useState(false)
  const busy = useRef(false)
  const once = useOnce()
  const press = usePress(mapProblem)
  const problem = useRef<HTMLDivElement>(null)
  useEffect(() => { if (error !== null) problem.current?.focus() }, [error])

  const keep = (next: Kept) => {
    setKept(next)
    keepUnsent(place, JSON.stringify(next) === JSON.stringify(none) ? null : next)
  }
  const save = async (content: Record<string, unknown>, approve: boolean) => {
    if (busy.current) return
    const owner = ownerOf(kept.owner)
    if (owner === 'wrong') return setOwnerProblem(t('studio.map.give.roleWrong'))
    busy.current = true
    setSending(true)
    setError(null)
    const now = press()
    const body = bodyOf(kind, content, { owner: owner === 'missing' ? null : owner.owner, area: kept.area, source: kept.source }, me)
    try {
      const { entry } = await once(body, (key) => calls.create(body, key))
      keepUnsent(place, null)
      if (now.isThere()) onMade(entry, approve)
    } catch (caught) {
      setError(caught)
      now.failed(caught)
    } finally {
      busy.current = false
      setSending(false)
    }
  }
  const conflict = conflictOf(error)
  const taken = conflict?.reason === 'taken' && conflict.entry ? conflict.entry : null
  return (
    <>
      <p className="text-label text-secondary">{t(`companyMap.write.about.${kind}`)}</p>
      <EntryForm
        kind={kind} id={null} was={start} first={kept.writing} names={[]} sources={sources} busy={sending} calls={calls} tryIt={calls.tryIt} mayApprove={mayApprove} {...(words && { words })}
        onWrite={(writing) => keep({ ...kept, writing })} onSave={(content, approve) => void save(content, approve)} onCancel={() => { keepUnsent(place, null); onCancel() }}
        source={kept.source} onSource={(source) => keep({ ...kept, source })}
        problem={
          <div ref={problem} tabIndex={-1} role="alert" className="flex flex-col gap-2 outline-none empty:hidden">
            {error !== null && <Problem error={error} />}
            {taken && <p><ShellLink href={hrefOf(taken)} className={LINK} data-taken-by={taken.id}>{t('companyMap.write.openTaken', { name: entryName(taken) })}</ShellLink></p>}
          </div>
        }
      >
        <div className="flex min-w-0 flex-col gap-2" data-write="owner">
          <OwnerChoice legend={t('studio.map.field.owner')} value={kept.owner} onChange={(owner) => { keep({ ...kept, owner }); setOwnerProblem(null) }} problem={ownerProblem} client={client} orgId={orgId} roles={roles} busy={sending} everyone />
        </div>
        <Labelled label={t('companyMap.area')} hint={t('companyMap.write.areaHint')}>
          {(ids) => (
            <>
              <input {...ids} type="text" dir="auto" list={`${id}-areas`} maxLength={COMPANY_MAP_LIMITS.areaChars} value={kept.area} disabled={sending} onChange={({ target }) => keep({ ...kept, area: target.value })} className={INPUT} data-write="area" />
              <datalist id={`${id}-areas`}>{areas.map((area) => <option key={area} value={area} />)}</datalist>
            </>
          )}
        </Labelled>
      </EntryForm>
    </>
  )
}
