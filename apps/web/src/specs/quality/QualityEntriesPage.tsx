/**
 * The organisation's questions about quality, `/o/:orgSlug/specs/quality-questions` (SCP-5): the catalogue that **Choose
 * quality targets** and the agent ask from, by topic. Every member reads it; Owners and Admins add questions of their
 * own, change the product's words, hide a question and take a change back.
 */
import { SPECS_LINK } from '../components/specs-styles'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { memberAllows, type PlatformClient, type SpecQualityEntry, type SpecQualityEntryList } from '@nexgile/platform-client'
import { QUALITY_SYSTEMS, QUALITY_TOPICS, type QualitySystem } from '@nexgile/spec-model/quality-catalogue'
import { organisationCatalogue, type OrgQualityEntry } from '@nexgile/spec-model/quality-entries'
import { Notice, PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { ConfirmDialog } from '../../settings/components/ConfirmDialog'
import { usePeriodicRefresh } from '../../settings/components/use-periodic-refresh'
import { formatDate } from '../../settings/format'
import { KeptInCode } from '../../settings/kept-in-code/KeptInCode'
import { holdsWords } from '../../shell/find-words'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { platform } from '../../shell/platform'
import { useShellTitle } from '../../shell/titles'
import { SEARCH_CHARS, useHasSearch } from '../components/ListSearch'
import { SkeletonRows, SpecsProblemNotice } from '../components/parts'
import { SPECS_FIELD, SPECS_PANEL, SpecsScreen } from '../components/SpecsScreen'
import { useChoicesInAddress } from '../hooks/useInAddress'
import { ORG_PAGE_REFRESH_MS } from '../org-pages'
import { BADGE } from '../standards/parts'
import { forgetQuality } from './catalogue'
import { entriesProblem, type EntriesProblem } from './entries-problem'
import { EntryDialog } from './EntryDialog'
import { SYSTEM_KEYS, TOPIC_KEYS } from './labels'

type Client = Pick<PlatformClient, 'call'>
type Dialog = { kind: 'add' } | { kind: 'change'; entry: OrgQualityEntry; revision: number } | { kind: 'reset'; entry: OrgQualityEntry } | null

const nameOf = (entry: Pick<OrgQualityEntry, 'name'>) => entry.name.en ?? Object.values(entry.name)[0] ?? ''
const sentenceOf = (entry: Pick<OrgQualityEntry, 'sentence'>): [string, string] => (Object.entries(entry.sentence)[0] ?? ['en', '']) as [string, string]

function EntryRow({ entry, change, mayManage, busy, problem, onChange, onHide, onReset }: { entry: OrgQualityEntry; change: SpecQualityEntry | undefined; mayManage: boolean; busy: boolean; problem: EntriesProblem | null; onChange(): void; onHide(): void; onReset(): void }) {
  const { t, i18n } = useTranslation()
  const name = nameOf(entry)
  const [language, sentence] = sentenceOf(entry)
  return (
    <li className="flex min-w-0 flex-col gap-2 p-3 sm:p-4" data-entry-id={entry.id} data-entry-origin={entry.origin} data-entry-hidden={entry.hidden}>
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        <h3 className="text-label-sm font-semibold wrap-anywhere">{name}</h3>
        {entry.origin === 'own' && <span className={`${BADGE} border-info/50 bg-info-tint`}>{t('specs.quality.entries.own')}</span>}
        {entry.origin === 'changed' && <span className={`${BADGE} border-info/50 bg-info-tint`}>{t('specs.quality.entries.changed')}</span>}
        {entry.hidden && <span className={`${BADGE} border-border bg-foreground/[0.04]`}>{t('specs.quality.entries.hidden')}</span>}
      </div>
      <p className="text-label-sm wrap-anywhere">{entry.question}</p>
      <code lang={language} className="rounded-md bg-foreground/[0.04] p-2 font-mono text-label-sm wrap-anywhere">{sentence}</code>
      {entry.usual.length === 0 ? (
        <p className="text-label-sm text-foreground/70">{t('specs.quality.noUsual')}</p>
      ) : (
        <ul className="flex flex-col gap-1.5 text-label-sm text-foreground/70">
          {entry.usual.map((u) => (
            <li key={u.text} className="wrap-anywhere">
              {t('specs.quality.usual', { text: u.text })}{' '}
              <a href={u.source.url} target="_blank" rel="noreferrer noopener" className={SPECS_LINK}>{u.source.title}</a>
            </li>
          ))}
        </ul>
      )}
      <p className="text-label-sm text-foreground/70 wrap-anywhere">{t('specs.quality.testedBy', { proof: entry.proof })}</p>
      <p className="text-label-sm text-foreground/70 wrap-anywhere">{t('specs.quality.entries.for', { systems: entry.systems.map((s) => t(SYSTEM_KEYS[s])).join(', ') })}</p>
      {change && <p className="text-label-sm text-foreground/70">{t('specs.quality.entries.changedBy', { name: change.updatedByName ?? t('specs.members.unnamed'), date: formatDate(change.updatedAt, i18n.language) ?? '' })}</p>}
      <SpecsProblemNotice problem={problem} />
      {mayManage && (
        <div className="flex flex-wrap gap-2">
          <SecondaryButton disabled={busy} onClick={onChange} aria-label={t('specs.quality.entries.changeOf', { name })} data-entry-change="">{t('specs.quality.entries.change')}</SecondaryButton>
          <SecondaryButton disabled={busy} onClick={onHide} aria-label={t(entry.hidden ? 'specs.quality.entries.showOf' : 'specs.quality.entries.hideOf', { name })} data-entry-hide="">{t(entry.hidden ? 'specs.quality.entries.show' : 'specs.quality.entries.hide')}</SecondaryButton>
          {entry.origin !== 'product' && (
            <SecondaryButton disabled={busy} onClick={onReset} aria-label={t(entry.origin === 'own' ? 'specs.quality.entries.deleteOf' : 'specs.quality.entries.resetOf', { name })} data-entry-reset="">
              {t(entry.origin === 'own' ? 'specs.quality.entries.delete' : 'specs.quality.entries.reset')}
            </SecondaryButton>
          )}
        </div>
      )}
    </li>
  )
}

/** The list without its reads and dialogs (unit tests render it with `react-dom/server`). */
export function QualityEntriesView({ value, system, words, mayManage, busy, problem = null, onSystem, onWords, onAdd, onChange, onHide, onReset }: {
  value: SpecQualityEntryList
  system: QualitySystem | ''
  /** What is looked for in the names, the questions and the sentences, and in the names of the topics. */
  words: string
  mayManage: boolean
  /** The entry whose change is on its way. */
  busy: string | null
  /** Why an entry could not be hidden or shown: said at the entry, which may be far down the page. */
  problem?: { entryId: string; problem: EntriesProblem } | null
  onSystem(system: QualitySystem | ''): void
  onWords(words: string): void
  onAdd(): void
  onChange(entry: OrgQualityEntry, revision: number): void
  onHide(entry: OrgQualityEntry, revision: number): void
  onReset(entry: OrgQualityEntry): void
}) {
  const { t } = useTranslation()
  const changes = new Map(value.items.map((item) => [item.entryId, item]))
  const all = organisationCatalogue(value.items)
  const entries = all.filter((e) => (!system || e.systems.includes(system)) && holdsWords(words, t(TOPIC_KEYS[e.topic]), ...Object.values(e.name), e.question, ...Object.values(e.sentence)))
  const hasSearch = useHasSearch(all.length, words)
  const manage = mayManage && value.enabled
  return (
    <>
      {!value.enabled && <Notice tone="info">{t('specs.quality.entries.off')}</Notice>}
      <div className={`${SPECS_PANEL} flex min-w-0 flex-wrap items-end justify-between gap-3 p-4`}>
        <div className="flex min-w-0 flex-col gap-1">
          <label htmlFor="quality-entries-system" className="text-label-sm font-medium">{t('specs.quality.kindOfSystem')}</label>
          <select id="quality-entries-system" value={system} onChange={(event) => onSystem(event.target.value as QualitySystem | '')} className={SPECS_FIELD} data-entries-system="">
            <option value="">{t('specs.quality.entries.everySystem')}</option>
            {QUALITY_SYSTEMS.map((s) => <option key={s} value={s}>{t(SYSTEM_KEYS[s])}</option>)}
          </select>
        </div>
        {hasSearch && (
          <div className="flex w-full min-w-0 flex-col gap-1 sm:w-64">
            <label htmlFor="quality-entries-words" className="text-label-sm font-medium">{t('specs.quality.entries.find')}</label>
            <input id="quality-entries-words" type="search" value={words} maxLength={SEARCH_CHARS} autoComplete="off" onChange={(event) => onWords(event.target.value)} className={SPECS_FIELD} data-entries-words="" />
          </div>
        )}
        <p className="me-auto flex min-h-11 items-center text-label-sm text-foreground/70" role="status" data-entries-count={entries.length}>{t('specs.quality.entries.count', { count: entries.length })}</p>
        {manage && <PrimaryButton onClick={onAdd} data-entries-add="">{t('specs.quality.entries.add')}</PrimaryButton>}
      </div>
      {entries.length === 0 && <p className="text-label-sm text-foreground/70" data-entries-none="">{t('specs.search.inList.none')}</p>}
      {QUALITY_TOPICS.map((topic) => {
        const own = entries.filter((e) => e.topic === topic)
        if (own.length === 0) return null
        return (
          <section key={topic} aria-labelledby={`quality-topic-${topic}`} className={`${SPECS_PANEL} flex min-w-0 flex-col`} data-entries-topic={topic}>
            <h2 id={`quality-topic-${topic}`} className="border-b border-border px-4 py-3 text-lg font-semibold tracking-tight">{t(TOPIC_KEYS[topic])}</h2>
            <ul className="flex min-w-0 flex-col divide-y divide-border">
              {own.map((entry) => {
                const change = changes.get(entry.id)
                const revision = change?.revision ?? 0
                return <EntryRow key={entry.id} entry={entry} change={change} mayManage={manage} busy={busy !== null} problem={problem?.entryId === entry.id ? problem.problem : null} onChange={() => onChange(entry, revision)} onHide={() => onHide(entry, revision)} onReset={() => onReset(entry)} />
              })}
            </ul>
          </section>
        )
      })}
    </>
  )
}

const EVERY_ENTRY: { system: QualitySystem | ''; q: string } = { system: '', q: '' }

export default function QualityEntriesPage({ client = platform }: { client?: Client }) {
  const { t } = useTranslation()
  const org = useCurrentOrg()
  const { orgId } = org
  useShellTitle('specs.quality.entries.title')
  const [state, setState] = useState<{ status: 'loading' } | { status: 'ready'; value: SpecQualityEntryList } | { status: 'error'; error: unknown }>({ status: 'loading' })
  const [{ system, q: words }, setLook] = useChoicesInAddress(EVERY_ENTRY, { system: ['', ...QUALITY_SYSTEMS] })
  const [dialog, setDialog] = useState<Dialog>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [problem, setProblem] = useState<{ entryId: string; problem: EntriesProblem } | null>(null)
  const [said, setSaid] = useState('')
  const reads = useRef(0)
  const running = useRef(false)

  const load = useCallback(async () => {
    const mine = ++reads.current
    try {
      const value = await client.call('specs.quality.list', { params: { orgId } })
      if (mine === reads.current) setState({ status: 'ready', value })
    } catch (error) {
      if (mine === reads.current) setState((now) => (now.status === 'ready' ? now : { status: 'error', error }))
    }
  }, [client, orgId])
  useEffect(() => {
    void load()
    return () => {
      reads.current += 1
    }
  }, [load])

  usePeriodicRefresh(() => void load(), ORG_PAGE_REFRESH_MS)

  /** The list with one entry changed or taken out, at once; documents opened in this tab read it again too. */
  const changed = (words: string, apply: (items: readonly SpecQualityEntry[]) => SpecQualityEntry[]) => {
    reads.current += 1
    forgetQuality()
    setState((now) => (now.status === 'ready' ? { status: 'ready', value: { ...now.value, items: apply(now.value.items) } } : now))
    setDialog(null)
    setSaid(words)
  }
  const saved = (item: SpecQualityEntry, words: string) => changed(words, (items) => [...items.filter((i) => i.entryId !== item.entryId), item])

  async function hide(entry: OrgQualityEntry, revision: number) {
    if (running.current || state.status !== 'ready') return
    running.current = true
    setBusy(entry.id)
    setProblem(null)
    try {
      const words = state.value.items.find((i) => i.entryId === entry.id)?.entry ?? null
      const item = await client.call('specs.quality.put', { params: { orgId, entryId: entry.id }, body: { revision, hidden: !entry.hidden, entry: words } })
      saved(item, t(entry.hidden ? 'specs.quality.entries.shown' : 'specs.quality.entries.nowHidden', { name: nameOf(entry) }))
    } catch (error) {
      const what = entriesProblem(error)
      setProblem({ entryId: entry.id, problem: what })
      if (what.stale) void load()
    } finally {
      running.current = false
      setBusy(null)
    }
  }

  // the entry of an open form, as it is now: somebody else may have changed or deleted it meanwhile
  const items = state.status === 'ready' ? state.value.items : null
  const opened = dialog?.kind === 'change' ? dialog : null
  const live = useMemo(() => {
    const entry = opened && items ? organisationCatalogue(items).find((one) => one.id === opened.entry.id) : undefined
    return entry && items ? { entry, revision: items.find((one) => one.entryId === entry.id)?.revision ?? 0 } : null
  }, [items, opened])

  return (
    <SpecsScreen orgSlug={org.slug} title={t('specs.quality.entries.title')} description={t('specs.quality.entries.intro')} data-quality-entries="">
      <p className="sr-only" role="status" data-entries-said="">{said}</p>
      <KeptInCode page="quality-questions" />
      {state.status === 'loading' && <SkeletonRows rows={4} label={t('specs.quality.loading')} />}
      {state.status === 'error' && <SpecsProblemNotice problem={entriesProblem(state.error)} onRetry={() => void load()} />}
      {state.status === 'ready' && (
        <QualityEntriesView
          value={state.value}
          system={system}
          words={words}
          mayManage={memberAllows(org, 'org.update')}
          busy={busy}
          problem={problem}
          onSystem={(next) => setLook((now) => ({ ...now, system: next }))}
          onWords={(q) => setLook((now) => ({ ...now, q }))}
          onAdd={() => setDialog({ kind: 'add' })}
          onChange={(entry, revision) => setDialog({ kind: 'change', entry, revision })}
          onHide={(entry, revision) => void hide(entry, revision)}
          onReset={(entry) => setDialog({ kind: 'reset', entry })}
        />
      )}
      {(dialog?.kind === 'add' || dialog?.kind === 'change') && (
        <EntryDialog
          client={client}
          orgId={orgId}
          entry={(live ?? opened)?.entry ?? null}
          revision={(live ?? opened)?.revision ?? 0}
          isGone={opened !== null && live === null}
          onSaved={(item) => saved(item, t('specs.quality.entries.saved'))}
          onStale={() => void load()}
          onClose={() => setDialog(null)}
        />
      )}
      {dialog?.kind === 'reset' && (
        <ConfirmDialog
          name="quality-entry-reset"
          danger={dialog.entry.origin === 'own'}
          title={t(dialog.entry.origin === 'own' ? 'specs.quality.entries.deleteTitle' : 'specs.quality.entries.resetTitle', { name: nameOf(dialog.entry) })}
          description={<p>{t(dialog.entry.origin === 'own' ? 'specs.quality.entries.deleteIntro' : 'specs.quality.entries.resetIntro')}</p>}
          confirmLabel={t(dialog.entry.origin === 'own' ? 'specs.quality.entries.delete' : 'specs.quality.entries.reset')}
          busyLabel={t('specs.quality.entry.saving')}
          describe={entriesProblem}
          onConfirm={async () => {
            const { id, origin } = dialog.entry
            try {
              await client.call('specs.quality.reset', { params: { orgId, entryId: id } })
            } catch (error) {
              // gone already: what the person asked for is so
              if (!entriesProblem(error).stale) throw error
            }
            changed(t(origin === 'own' ? 'specs.quality.entries.deleted' : 'specs.quality.entries.wasReset'), (items) => items.filter((i) => i.entryId !== id))
          }}
          onClose={() => setDialog(null)}
        />
      )}
    </SpecsScreen>
  )
}
