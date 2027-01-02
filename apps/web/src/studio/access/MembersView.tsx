/**
 * Who may see and change a project (ORG-1, docs/agents/project-members.md): everybody in the organisation, or only the people and groups that
 * stand here. Whoever manages the project changes it, and everybody who sees the project can read it. Beside it stands what is locked (ORG-4).
 */
import { useCallback, useEffect, useId, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { GitBranch, Store } from 'lucide-react'
import { written } from '@nexgile/agent-spec/signs'
import { memberAllows, type StudioAccessEntry, type StudioAccessWho, type StudioProjectAccess, type StudioProjectAccessKind, type StudioProjectRight } from '@nexgile/platform-client'
import { useMoreLines } from '@nexgile/ui/page-search'
import { formatList, formatNumber } from '../../format'
import { Notice, PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { ConfirmDialog } from '../../settings/components/ConfirmDialog'
import { usePeriodicRefresh } from '../../settings/components/use-periodic-refresh'
import { FeatureDisabledPage } from '../../shell/FlagGate'
import { holdsWords } from '../../shell/find-words'
import { LoadingRows } from '../../shell/LoadingState'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { platform } from '../../shell/platform'
import { useSession } from '../../shell/session'
import { MoreButton, Problem, SaidHere, SCROLLS } from '../changes/parts'
import { useReadAgain } from '../changes/use-read'
import { useFindInAddress } from '../find-in-address'
import type { StudioClient } from '../home-store'
import { CARD, PAGE_STACK, SECTION_TITLE, SUMMARY } from '../layout'
import { LockCards } from '../locks/LockCards'
import { usePress } from '../meanwhile'
import { useOnce } from '../once'
import { studioPath } from '../paths'
import type { ProjectViewProps } from '../project/views'
import { FIELD, useStep } from '../release/parts'
import { studioProblem, unlessSo, untilGone } from '../studio-errors'
import { Belongs } from '../units/Belongs'
import { aboutWho, ACCESS_FLAG, accessProblem, MAY, MEANS, nameOfWho, RIGHT, RIGHTS, ROLE, sinceWords } from './access-words'
import { AccessStore } from './access-store'
import { LetIn } from './LetIn'
import { afterSent, Avatar, because, NextWhy, Refused } from './parts'
import { WhoPicker } from './WhoPicker'

/** Somebody else may give or take a right while the page is open. */
const REFRESH_MS = 8_000
/** Fewer entries than this are seen at once: they need no search. */
const FEW = 12
/** So many entries are drawn at first, and with each press on "Show more". */
const STEP = 100

const CELL = 'min-w-0 py-2.5 align-top max-md:py-0 md:px-3'
const HEAD = 'px-3 py-2 text-start font-medium text-secondary'

interface RowProps {
  entry: StudioAccessEntry
  mayManage: boolean
  isBusy: boolean
  onChange(may: StudioProjectRight): void
  onTake(): void
}

export function Row({ entry, mayManage, isBusy, onChange, onTake }: RowProps) {
  const { t } = useTranslation()
  const { id, who, may, roleForbids, reason } = entry
  const name = nameOfWho(who)
  const about = aboutWho(t, who)
  return (
    <tr role="row" className="border-t border-border max-md:grid max-md:grid-cols-[minmax(0,1fr)_auto] max-md:gap-x-3 max-md:gap-y-2 max-md:py-3" data-access-entry={id} data-may={may}>
      <th role="rowheader" scope="row" className={`${CELL} text-start font-normal max-md:col-span-2`}>
        <span className="flex min-w-0 items-start gap-2.5">
          <Avatar name={name} isGroup={who.kind !== 'person'} />
          <span className="min-w-0 pt-0.5 wrap-anywhere"><bdi className="font-semibold">{name}</bdi> {about && <bdi className="text-label-sm text-secondary">{about}</bdi>}</span>
        </span>
      </th>
      <td role="cell" className={CELL}>
        {mayManage ? (
          <select value={may} aria-label={t('studio.access.rightOf', { name })} aria-disabled={isBusy || undefined} onChange={(event) => onChange(event.target.value as StudioProjectRight)} className={`${FIELD} h-8 max-w-full text-label-sm`} data-access-right="">
            {RIGHTS.map((right) => <option key={right} value={right}>{t(RIGHT[right])}</option>)}
          </select>
        ) : <span className="inline-block pt-0.5">{t(RIGHT[may])}</span>}
        {who.kind === 'person' && roleForbids.length > 0 && <p className="mt-1 max-w-xs text-label-sm text-secondary" data-role-forbids="">{t('studio.access.roleForbids', { role: t(ROLE[who.role]), rights: formatList(roleForbids.map((right) => t(RIGHT[right]))) })}</p>}
      </td>
      <td role="cell" className={`${CELL} text-label-sm md:pt-3 max-md:col-span-2 max-md:row-start-3 wrap-anywhere`}>
        <span dir="auto">{sinceWords(t, entry)}</span>
        {reason && <span dir="auto" className="block text-secondary" data-access-reason="">“{written(reason)}”</span>}
      </td>
      <td role="cell" className={`${CELL} text-end max-md:col-start-2 max-md:row-start-2`}>
        {mayManage && <SecondaryButton onClick={onTake} aria-disabled={isBusy || undefined} aria-label={t('studio.access.takeOf', { name })} className="h-8 whitespace-nowrap text-label-sm" data-access-take="">{t('studio.access.take')}</SecondaryButton>}
      </td>
    </tr>
  )
}

function Warning({ icon: Icon, name, children }: { icon: typeof Store; name: string; children: ReactNode }) {
  return (
    <p className="flex min-w-0 items-start gap-2 rounded-lg border border-[color:var(--info-solid)] bg-sunken px-3 py-2 text-label-sm wrap-anywhere" data-access-elsewhere={name}>
      <Icon aria-hidden="true" className="mt-0.5 size-4 shrink-0" /><span className="min-w-0">{children}</span>
    </p>
  )
}

/** What each right is, for whoever wants to know before they give one. */
function Meanings() {
  const { t } = useTranslation()
  return (
    <details className="min-w-0" data-access-meanings="">
      <summary className={SUMMARY}>{t('studio.access.means.heading')}</summary>
      <dl className="mt-3 grid min-w-0 gap-x-4 gap-y-2 text-label-sm sm:grid-cols-[auto_minmax(0,1fr)]">
        {RIGHTS.map((right) => <div key={right} className="contents"><dt className="font-medium">{t(RIGHT[right])}</dt><dd className="min-w-0 text-secondary">{t(MEANS[right])}</dd></div>)}
      </dl>
    </details>
  )
}

/** What waits for a yes: to show the project to everybody, to give up the own right on it, or, for an Owner or Admin, to take a further one. */
type Asks = { what: 'open' } | { what: 'more' } | { what: 'self'; entry: StudioAccessEntry; may: StudioProjectRight | null }

export default function MembersView({ project, files, onReload, client = platform }: Pick<ProjectViewProps, 'project' | 'files' | 'onReload'> & { client?: StudioClient }) {
  const { t } = useTranslation()
  const org = useCurrentOrg()
  const self = useSession().session?.user.id ?? null
  const params = useMemo(() => ({ orgId: org.orgId, projectId: project.id }), [org.orgId, project.id])
  const store = useMemo(() => new AccessStore<StudioProjectAccess>(() => client.call('studio.access.get', { params })), [client, params])
  const { value, error, reading } = useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot)
  const again = useReadAgain(store.read, error)
  const [asks, setAsks] = useState<Asks | null>(null)
  const { busy, error: refused, run } = useStep(() => void store.read(), accessProblem)
  const press = usePress(accessProblem)
  useEffect(() => void store.read(), [store])
  usePeriodicRefresh(() => { if (busy === null && asks === null) void store.read() }, REFRESH_MS)
  const [said, setSaid] = useState('')
  const [words, setWords] = useFindInAddress('person')
  const [why, setWhy] = useState('')
  const [most, setMost] = useMoreLines(STEP)
  const id = useId()
  const heading = useRef<HTMLHeadingElement>(null)
  const isBusy = busy !== null

  if (error !== null && studioProblem(error).switchedOff) return <FeatureDisabledPage flag={ACCESS_FLAG} />
  if (org.personal) return <div className={SCROLLS} data-studio-members="" data-ready=""><Notice tone="info">{t('studio.access.personal')}</Notice></div>

  /** Each change says what is so now, and the page of the project reads who sees it. */
  const act = async (change: () => Promise<StudioProjectAccess | undefined>, done: string) => {
    await store.act(change)
    setSaid(done)
    setWhy(afterSent(why))
    void onReload()
  }
  const open = (access: StudioProjectAccessKind, was: StudioProjectAccessKind) =>
    act(() => client.call('studio.access.open', { params, body: { access, was, ...because(why) } }), t(access === 'people' ? 'studio.access.said.shut' : 'studio.access.said.opened'))
  const isSo = (id: string, may: StudioProjectRight | null) => async () => ((await client.call('studio.access.get', { params })).entries.find((one) => one.id === id)?.may ?? null) === may
  const change = ({ id: entryId, who, may: was }: StudioAccessEntry, may: StudioProjectRight) =>
    act(() => unlessSo(client.call('studio.access.change', { params: { ...params, entryId }, body: { may, was, ...because(why) } }), isSo(entryId, may)), t('studio.access.said.changed', { name: nameOfWho(who), right: t(RIGHT[may]) }))
  const take = ({ id: entryId, who }: StudioAccessEntry) =>
    act(async () => { await unlessSo(untilGone(client.call('studio.access.remove', { params: { ...params, entryId }, body: because(why) })), isSo(entryId, null)); return undefined }, t('studio.access.said.taken', { name: nameOfWho(who) }))
  const isSelf = ({ who, may }: StudioAccessEntry) => who.kind === 'person' && who.id === self && may === 'manage'

  const entries = value?.entries ?? []
  const shown = words.trim() === '' ? entries : entries.filter(({ who }) => holdsWords(words, nameOfWho(who), who.kind === 'person' ? who.email : ''))
  const isShut = value?.access === 'people'
  return (
    <div className={SCROLLS} data-keeps-place="page" data-studio-members="" data-ready={value ? '' : undefined}>
      <div className="mx-auto grid w-full max-w-7xl min-w-0 items-start gap-4 min-[75rem]:grid-cols-[minmax(0,1fr)_26rem]">
        <div className={PAGE_STACK}>
          <section aria-labelledby={`${id}-title`} className={CARD}>
            <div className="flex min-w-0 flex-wrap items-center justify-between gap-x-4 gap-y-2">
              <h2 id={`${id}-title`} ref={heading} tabIndex={-1} className={SECTION_TITLE}>{t('studio.access.title')}</h2>
              {value && (value.mayManage ? (
                <select
                  value={value.access} aria-label={t('studio.access.who.label')} aria-disabled={isBusy || undefined} className={`${FIELD} h-10 max-w-full font-medium`} data-access-who=""
                  onChange={(event) => {
                    const access = event.target.value as StudioProjectAccessKind
                    if (access === 'everyone') setAsks({ what: 'open' })
                    else void run('open', () => open(access, value.access))
                  }}
                >
                  <option value="everyone">{t('studio.access.who.everyone')}</option>
                  <option value="people">{t('studio.access.who.people')}</option>
                </select>
              ) : <p className="font-medium" data-access-who={value.access}>{t(isShut ? 'studio.access.who.people' : 'studio.access.who.everyone')}</p>)}
            </div>
            {error !== null && <Problem error={error} reading={reading} onRetry={again} />}
            {!value && error === null && <LoadingRows label={t('studio.access.loading')} />}
            {value && (
              <>
                <p className="text-label-sm text-secondary wrap-anywhere" data-access-about={value.access}>{isShut ? t('studio.access.about.people') : project.unit?.name ? t('studio.unit.belongs.everyone', { name: written(project.unit.name) }) : t('studio.access.about.everyone')}</p>
                <Belongs client={client} what="project" id={project.id} name={project.title} unit={project.unit} mayPlace={value.mayManage} isShut={isShut} onPlaced={() => { void store.read(); void onReload() }} />
                {isShut && value.elsewhere.repository !== null && <Warning icon={GitBranch} name="repository">{t('studio.access.elsewhere.repository', { repository: value.elsewhere.repository })}</Warning>}
                {isShut && value.elsewhere.store && <Warning icon={Store} name="store">{t('studio.access.elsewhere.store')}</Warning>}
                {value.mayManage && entries.length < value.limit && (
                  <Add client={client} params={params} why={why} isBusy={isBusy} onAdd={(who, may, send) => run('add', () => act(send, t('studio.access.said.added', { name: nameOfWho(who), right: t(RIGHT[may]) })))} />
                )}
                {value.mayManage && entries.length >= value.limit && <p className="text-label-sm" data-access-full="">{t('studio.access.refused.entries', { max: formatNumber(value.limit) })}</p>}
                {value.mayManage && <NextWhy value={why} onChange={setWhy} />}
                <Refused error={refused} />
                <SaidHere isResult>{said && refused === null && <p className="text-label-sm" data-access-said="">{said}</p>}</SaidHere>
                {entries.length > FEW && (
                  <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2">
                    <label htmlFor={`${id}-find`} className="text-label-sm font-medium">{t('studio.access.findHere')}</label>
                    <input id={`${id}-find`} type="search" dir="auto" maxLength={200} value={words} onChange={(event) => setWords(event.target.value)} className={`${FIELD} h-9 min-w-0 flex-1 basis-48 text-label-sm`} data-access-find="" />
                    <p role="status" className="text-label-sm text-secondary">{t('studio.access.shown', { number: formatNumber(shown.length), all: formatNumber(entries.length) })}</p>
                  </div>
                )}
                {entries.length === 0 ? <p className="py-2 text-label" data-access-none="">{t('studio.access.none')}</p> : shown.length > 0 && (
                  <table role="table" aria-labelledby={`${id}-title`} className="w-full min-w-0 table-fixed text-label max-md:block" data-access-entries={entries.length}>
                    <thead role="rowgroup" className="max-md:sr-only">
                      <tr role="row">
                        <th role="columnheader" scope="col" className={`${HEAD} w-[38%] text-label-sm`}>{t('studio.access.column.who')}</th>
                        <th role="columnheader" scope="col" className={`${HEAD} w-[23%] text-label-sm`}>{t('studio.access.column.may')}</th>
                        <th role="columnheader" scope="col" className={`${HEAD} text-label-sm`}>{t('studio.access.column.since')}</th>
                        <th role="columnheader" scope="col" className={`${HEAD} w-34 text-label-sm`}><span className="sr-only">{t('studio.access.take')}</span></th>
                      </tr>
                    </thead>
                    <tbody role="rowgroup" className="max-md:block">
                      {shown.slice(0, most).map((entry) => (
                        <Row
                          key={entry.id} entry={entry} mayManage={value.mayManage} isBusy={isBusy}
                          onChange={(may) => { if (isSelf(entry)) setAsks({ what: 'self', entry, may }); else void run('change', () => change(entry, may)) }}
                          onTake={() => {
                            if (isSelf(entry)) return setAsks({ what: 'self', entry, may: null })
                            void run('take', async ({ focus }) => {
                              await take(entry)
                              // the button is gone with its row
                              focus(heading.current)
                            })
                          }}
                        />
                      ))}
                    </tbody>
                  </table>
                )}
                {shown.length > most && <MoreButton reading={false} onMore={() => setMost(most + STEP)} className="self-center">{t('studio.access.more', { number: formatNumber(shown.length - most) })}</MoreButton>}
                {entries.length > 0 && shown.length === 0 && <p className="py-2 text-label" data-access-found-none="">{t('studio.access.foundNone')}</p>}
                <Meanings />
              </>
            )}
          </section>
          <div className="flex min-w-0 flex-col items-start gap-3 rounded-xl border border-border bg-sunken px-4 py-3 text-label-sm text-secondary sm:px-5" data-access-owners="">
            <p><strong className="font-semibold text-foreground">{t('studio.access.owners.who')}</strong> {t('studio.access.owners.text')}</p>
            {value && isShut && !value.mayManage && memberAllows(org, 'studio.people.manage') && <SecondaryButton onClick={() => setAsks({ what: 'more' })} data-let-in-more="">{t('studio.access.letIn.more')}</SecondaryButton>}
          </div>
        </div>
        <LockCards client={client} params={params} files={files} onReload={onReload} />
      </div>
      {asks?.what === 'more' && (
        <LetIn
          client={client} orgId={org.orgId} project={project} has={project.may ?? 'look'} onClose={() => setAsks(null)} onRefused={() => void store.read()}
          onDone={() => { setAsks(null); setSaid(t('studio.access.said.more')); void store.read(); void onReload() }}
        />
      )}
      {asks?.what === 'open' && (
        <ConfirmDialog
          name="studio-access-open" title={t('studio.access.opening.title')} description={t('studio.access.opening.text')} confirmLabel={t('studio.access.opening.button')} busyLabel={t('studio.access.saving')}
          describe={(caught) => accessProblem(t, caught)} onClose={() => setAsks(null)}
          onConfirm={() => press().watch(open('everyone', 'people').then(() => setAsks(null)))}
        />
      )}
      {asks?.what === 'self' && (
        <ConfirmDialog
          name="studio-access-self" danger title={t('studio.access.self.title')} confirmLabel={t('studio.access.self.button')} busyLabel={t('studio.access.saving')}
          description={t(asks.may === null && isShut ? 'studio.access.self.gone' : 'studio.access.self.less')} describe={(caught) => accessProblem(t, caught)} onClose={() => setAsks(null)}
          onConfirm={() => {
            const now = press()
            return now.watch((async () => {
              const { entry, may } = asks
              if (may === null && isShut) {
                await untilGone(client.call('studio.access.remove', { params: { ...params, entryId: entry.id }, body: because(why) }))
                setAsks(null)
                now.go(studioPath(org.slug))
                return
              }
              await (may === null ? take(entry) : change(entry, may))
              setAsks(null)
            })())
          }}
        />
      )}
    </div>
  )
}

interface AddProps {
  client: StudioClient
  params: { orgId: string; projectId: string }
  why: string
  isBusy: boolean
  onAdd(who: StudioAccessWho, may: StudioProjectRight, send: () => Promise<StudioProjectAccess>): Promise<void>
}

function Add({ client, params, why, isBusy, onAdd }: AddProps) {
  const { t } = useTranslation()
  const [chosen, setChosen] = useState<StudioAccessWho | null>(null)
  const [may, setMay] = useState<StudioProjectRight>('change')
  const [isMissing, setIsMissing] = useState(false)
  const field = useRef<HTMLInputElement>(null)
  const once = useOnce()
  const find = useCallback(async (q: string, signal: AbortSignal) => {
    const { found, more } = await client.call('studio.access.find', { params, query: { q } }, { signal })
    return { found: found.map(({ who, may: has }) => ({ who, there: has === null ? null : t('studio.access.add.there', { right: t(RIGHT[has]) }) })), more }
  }, [client, params, t])
  return (
    <form
      noValidate className="flex min-w-0 flex-wrap items-start gap-2" data-access-add=""
      onSubmit={(event) => {
        event.preventDefault()
        if (isBusy) return
        if (!chosen) {
          setIsMissing(true)
          field.current?.focus()
          return
        }
        const body = { kind: chosen.kind, id: chosen.id, may, ...because(why) }
        void onAdd(chosen, may, async () => {
          const now = await once(body, (idempotencyKey) => client.call('studio.access.add', { params, body }, { idempotencyKey }))
          setChosen(null)
          field.current?.focus()
          return now
        })
      }}
    >
      <WhoPicker
        label={t('studio.access.add.label')} chosen={chosen} field={field} find={find} disabled={isBusy} problem={isMissing ? t('studio.access.add.missing') : null}
        onChoose={(who) => { setChosen(who); setIsMissing(false) }}
      />
      <select value={may} aria-label={t('studio.access.add.may')} onChange={(event) => setMay(event.target.value as StudioProjectRight)} className={`${FIELD} h-10 max-w-full`} data-access-may="">
        {RIGHTS.map((right) => <option key={right} value={right}>{t(MAY[right])}</option>)}
      </select>
      <PrimaryButton type="submit" aria-disabled={isBusy || undefined} className="h-10" data-access-send="">{t('studio.access.add.button')}</PrimaryButton>
    </form>
  )
}
