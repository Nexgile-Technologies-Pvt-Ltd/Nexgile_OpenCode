/**
 * JSY-5: **Take over earlier history**. What waits is on top: each entry as it was read, with its words, to take over as
 * it is, to correct first or to discard; or all of them at once, with their names or without. Below it, three ways to
 * find more: the agent reads a file, a connected source lists its versions, or the person writes an entry and names
 * what proves it.
 *
 * Nothing here is an approval in Nexgile, and the dialog says so. A day after the one the document was made here is
 * refused in the field, and by the server.
 */
import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { PastVersion, PastVersionFacts, PastVersionList } from '@nexgile/platform-client'
import { focusSoon } from '@nexgile/ui/focus-soon'
import { saysHalfDate } from '@nexgile/ui/half-dates'
import { DangerButton, PrimaryButton, SecondaryButton, TextField } from '../../pages/page-parts'
import { JobInLine, waitingJob } from '../../cloud/line/JobInLine'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import { useFlag } from '../../shell/flags'
import { AgentSetupCard } from '../agent/AgentSetupCard'
import { JobTrouble } from '../agent/JobTrouble'
import { agentProblem, isActive } from '../agent/model'
import { SpecsProblemNotice } from '../components/parts'
import { SPECS_LINK_ACTION as LINK } from '../components/specs-styles'
import { KNOWLEDGE_POLL_MS } from '../knowledge/model'
import { projectOfPath } from '../paths'
import { ChoiceList, useChoices } from '../sources/SourceTarget'
import { fileChoices, type FileChoice } from '../sources/choices'
import type { SpecsProblem } from '../specs-errors'
import { Submitter } from '../submission'
import { correctedFields, draftFault, draftOf, EMPTY_DRAFT, FACT_FIELDS, factsOf, factWords, FIELD_KEYS, isProofUrl, pastVersionProblem, problemPlace, readingWords, titleOf, tooNewWords, waitingWords, type Draft, type FactField, type Words } from './model'
import { useDays, type PastVersionsClient } from './PastVersions'

const MOST: Partial<Record<FactField, number>> = { version: 100, author: 200, approvedBy: 200, meaning: 200 }

/** The six fields of an entry; `fault` is said under its field. */
export function FactFields({ draft, madeOn, fault, disabled, change }: { draft: Draft; madeOn: string; fault: { field: FactField; words: string } | null; disabled: boolean; change(next: Partial<Draft>): void }) {
  const { t } = useTranslation()
  const id = useId()
  return (
    <div className="grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-2" data-past-version-fields="">
      {FACT_FIELDS.map((field) => (
        <TextField
          key={field}
          id={`${id}-${field}`}
          label={t(FIELD_KEYS[field])}
          type={field === 'datedOn' || field === 'approvedOn' ? 'date' : 'text'}
          {...(field === 'datedOn' || field === 'approvedOn' ? { max: madeOn } : { maxLength: MOST[field], dir: 'auto', autoComplete: 'off' })}
          {...(field === 'meaning' ? { hint: t('specs.pastVersions.field.meaningHint') } : {})}
          value={draft[field]}
          onChange={(e) => change({ [field]: e.target.value })}
          error={fault?.field === field ? fault.words : undefined}
          disabled={disabled}
          className="w-full min-w-0"
          data-past-field={field}
        />
      ))}
    </div>
  )
}

export interface ProposalProps {
  entry: PastVersion
  /** The person's words, once they corrected something. */
  draft: Draft
  open: boolean
  fault: { field: FactField; words: string } | null
  /** It cannot be taken over as it is, and nobody pressed the button yet. */
  incomplete: Words | null
  busy: boolean
  madeOn: string
  problem: SpecsProblem | null
  onOpen(open: boolean): void
  onChange(next: Partial<Draft>): void
  onTake(): void
  onDiscard(): void
}

/** One entry that waits: what was read and its words, or its fields. */
export function Proposal({ entry, draft, open, fault, incomplete, busy, madeOn, problem, onOpen, onChange, onTake, onDiscard }: ProposalProps) {
  const { t } = useTranslation()
  const { day } = useDays()
  const facts = factsOf(draft)
  const title = titleOf(facts)
  const name = t(title.key, title.values)
  const from = waitingWords(entry)
  return (
    <li className="flex min-w-0 flex-col gap-2 rounded-md border border-border p-3" data-past-proposal={entry.id}>
      <h4 className="min-w-0 break-words text-label-sm font-medium" dir="auto">{name}</h4>
      {(from || entry.proof.url) && (
        <p className="min-w-0 break-words text-label-sm text-foreground/70" data-past-proposal-from="">
          {from && t(from.key, from.values)}{' '}
          {entry.proof.url && (
            <a href={entry.proof.url} target="_blank" rel="noopener noreferrer nofollow" className={LINK} aria-label={t('specs.pastVersions.entry.proofLinkOf', { entry: name })}>
              {t('specs.pastVersions.entry.proofLink')}
            </a>
          )}
        </p>
      )}
      {!open && (
        <p className="min-w-0 break-words text-label-sm" data-past-proposal-words="">
          {factWords({ ...facts, origin: entry.origin, namesLeftOut: false, corrected: correctedFields(entry, facts) }, day)
            .map((w) => t(w.key, w.values))
            .join(' ')}
        </p>
      )}
      {entry.quote && (
        <p className="min-w-0 break-words text-label-sm text-foreground/70">
          {t('specs.pastVersions.entry.quote')} <q dir="auto">{entry.quote}</q>
        </p>
      )}
      {!open && incomplete && <p className="text-label-sm" data-past-proposal-incomplete="">{t(incomplete.key, incomplete.values)}</p>}
      {open && <FactFields draft={draft} madeOn={madeOn} fault={fault} disabled={busy} change={onChange} />}
      <SpecsProblemNotice problem={problem} />
      <div className="flex flex-wrap gap-2">
        {(open || !incomplete) && <PrimaryButton onClick={onTake} disabled={busy} aria-label={t('specs.pastVersions.takeOf', { entry: name })} data-past-proposal-take="">{t('specs.pastVersions.take')}</PrimaryButton>}
        <SecondaryButton onClick={() => onOpen(!open)} disabled={busy} aria-expanded={open} aria-label={t(open ? 'specs.pastVersions.closeOf' : 'specs.pastVersions.correctOf', { entry: name })} data-past-proposal-correct="">
          {t(open ? 'specs.pastVersions.closeFields' : 'specs.pastVersions.correct')}
        </SecondaryButton>
        <DangerButton onClick={onDiscard} disabled={busy} aria-label={t('specs.pastVersions.discardOf', { entry: name })} data-past-proposal-discard="">{t('specs.pastVersions.discard')}</DangerButton>
      </div>
    </li>
  )
}

export type Way = 'agent' | 'source' | 'hand'
const WAY_KEYS: Record<Way, string> = { agent: 'specs.pastVersions.way.agent', source: 'specs.pastVersions.way.source', hand: 'specs.pastVersions.way.hand' }

export interface TakeOverDialogProps {
  client: PastVersionsClient
  orgId: string
  projectId: string
  documentId: string
  data: PastVersionList
  reload(): Promise<void>
  onClose(): void
}

export function TakeOverDialog({ client, orgId, projectId, documentId, data, reload, onClose }: TakeOverDialogProps) {
  const { t } = useTranslation()
  const { day } = useDays()
  const id = useId()
  const manage = data.manage!
  const { madeOn, proposed } = data
  const [drafts, setDrafts] = useState<Readonly<Record<string, Draft>>>({})
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set())
  const [tried, setTried] = useState<ReadonlySet<string>>(new Set())
  const [withoutNames, setWithoutNames] = useState(false)
  const usesAi = useFlag('cloud.ai', orgId)
  const [busy, setBusy] = useState(false)
  const [said, setSaid] = useState<Words | null>(null)
  /** Where the last thing went wrong: at an entry, at all of them, or at the way that was used. */
  const [problem, setProblem] = useState<{ at: string; problem: SpecsProblem } | null>(null)
  const area = useRef<HTMLDivElement>(null)
  /** One change at a time, also for a double click that comes before the page is drawn again. */
  const working = useRef(false)
  const ways: Way[] = [...(usesAi ? (['agent'] as const) : []), ...(manage.sourceKinds.length > 0 ? (['source'] as const) : []), 'hand']
  const [chosen, setWay] = useState<Way | null>(null)
  const way = chosen ?? ways[0]!

  const reading = isActive(manage.agent.job)
  useEffect(() => {
    if (!reading) return
    // a read that fails is made again by the next turn
    const timer = setInterval(() => void reload(), KNOWLEDGE_POLL_MS)
    return () => clearInterval(timer)
  }, [reading, reload])

  const draftFor = (entry: PastVersion) => drafts[entry.id] ?? draftOf(entry)
  const faultOf = (entry: PastVersion) => draftFault(draftFor(entry), madeOn, day)
  const complete = proposed.filter((e) => !faultOf(e))
  const words = (fault: ReturnType<typeof draftFault>) => (fault ? { field: fault.field, words: t(fault.key, fault.values) } : null)
  const focus = (selector: string) => focusSoon(() => area.current?.querySelector<HTMLElement>(selector))

  async function run(at: string, change: () => Promise<Words | null>, problemOf = pastVersionProblem): Promise<boolean> {
    if (working.current) return false
    working.current = true
    setBusy(true)
    setProblem(null)
    setSaid(null)
    try {
      const done = await change()
      await reload()
      setSaid(done)
      return true
    } catch (error) {
      setProblem({ at, problem: problemOf(error) })
      // somebody else may have taken over or discarded an entry: the list shows what still waits
      await reload()
      return false
    } finally {
      working.current = false
      setBusy(false)
    }
  }

  const params = { orgId, documentId }
  /** The button that was pressed is gone with its entry: taken over, discarded, or decided by somebody else meanwhile. */
  const focusNext = (next: PastVersion | undefined, pressed: PastVersion | undefined) =>
    focusSoon(() => {
      if (pressed && area.current?.querySelector(`[data-past-proposal="${pressed.id}"]`)) return null
      return area.current?.querySelector<HTMLElement>(next ? `[data-past-proposal="${next.id}"] button` : '[data-past-way]')
    })
  async function take(entries: readonly PastVersion[], at: string) {
    const [one] = entries
    if (entries.some((e) => saysHalfDate(area.current?.querySelector(`[data-past-proposal="${e.id}"]`)))) return
    if (entries.length === 1 && one && faultOf(one)) {
      setTried((s) => new Set(s).add(one.id))
      setOpen((s) => new Set(s).add(one.id))
      focus(`[data-past-proposal="${one.id}"] [data-past-field="${faultOf(one)!.field}"]`)
      return
    }
    const next = proposed.find((e) => !entries.includes(e))
    await run(at, async () => {
      const { taken } = await client.call('specs.pastVersions.confirm', { params, body: { entries: entries.map((e) => ({ id: e.id, ...factsOf(draftFor(e)) })), withoutNames } })
      return { key: 'specs.pastVersions.taken', values: { count: taken } }
    })
    focusNext(next, one)
  }
  async function discard(entry: PastVersion) {
    const next = proposed.find((e) => e.id !== entry.id)
    await run(entry.id, async () => (await client.call('specs.pastVersions.remove', { params, body: { ids: [entry.id], onlyProposed: true } }), { key: 'specs.pastVersions.discarded' }))
    focusNext(next, entry)
  }
  const place = problem && problemPlace(problem.at, proposed)
  const problemAt = (at: string) => (place === at ? problem!.problem : null)

  return (
    <SettingsDialog
      name="past-versions"
      title={t('specs.pastVersions.dialog.title')}
      description={
        <>
          <p>{t('specs.pastVersions.dialog.about')}</p>
          <p>{t('specs.pastVersions.dialog.until', { day: day(madeOn) })}</p>
        </>
      }
      wide="lg"
      scrollBody
      busy={busy}
      onClose={onClose}
      actions={<SecondaryButton onClick={onClose} disabled={busy} data-past-versions-close="">{t('specs.pastVersions.dialog.close')}</SecondaryButton>}
    >
      <div ref={area} className="flex min-w-0 flex-col gap-4">
        <p role="status" data-press-result="" className={said ? 'text-label-sm' : 'sr-only'} data-past-versions-said="">{said ? t(said.key, said.values) : ''}</p>
        <SpecsProblemNotice problem={problemAt('list')} />
        {proposed.length > 0 && (
          <section className="flex min-w-0 flex-col gap-3" aria-labelledby={`${id}-review`} data-past-proposals={proposed.length}>
            <h3 id={`${id}-review`} className="text-label font-medium">{t('specs.pastVersions.review.title', { count: proposed.length })}</h3>
            <label className="flex w-fit items-start gap-2 text-label-sm">
              <input type="checkbox" className="mt-0.5 shrink-0" checked={withoutNames} onChange={(e) => setWithoutNames(e.target.checked)} disabled={busy} data-past-without-names="" />
              <span className="flex flex-col">
                {t('specs.pastVersions.review.withoutNames')}
                <span className="text-foreground/70">{t('specs.pastVersions.review.withoutNamesHint')}</span>
              </span>
            </label>
            {complete.length > 1 && (
              <PrimaryButton className="self-start" onClick={() => void take(complete, 'list')} disabled={busy} data-past-take-all={complete.length}>{t('specs.pastVersions.review.takeAll', { count: complete.length })}</PrimaryButton>
            )}
            <ul className="flex min-w-0 flex-col gap-3">
              {proposed.map((entry) => (
                <Proposal
                  key={entry.id}
                  entry={entry}
                  draft={draftFor(entry)}
                  open={open.has(entry.id)}
                  fault={tried.has(entry.id) ? words(faultOf(entry)) : null}
                  incomplete={faultOf(entry)}
                  busy={busy}
                  madeOn={madeOn}
                  problem={problemAt(entry.id)}
                  onOpen={(on) => {
                    setOpen((s) => {
                      const next = new Set(s)
                      if (on) next.add(entry.id)
                      else next.delete(entry.id)
                      return next
                    })
                    if (on) focus(`[data-past-proposal="${entry.id}"] [data-past-field]`)
                  }}
                  onChange={(change) => setDrafts((d) => ({ ...d, [entry.id]: { ...(d[entry.id] ?? draftOf(entry)), ...change } }))}
                  onTake={() => void take([entry], entry.id)}
                  onDiscard={() => void discard(entry)}
                />
              ))}
            </ul>
          </section>
        )}
        <fieldset className="flex min-w-0 flex-col gap-1">
          <legend className="mb-1 text-label font-medium">{t(proposed.length > 0 ? 'specs.pastVersions.way.more' : 'specs.pastVersions.way.title')}</legend>
          {ways.map((w) => (
            <label key={w} className="flex min-h-7 w-fit items-center gap-2 text-label-sm">
              <input
                type="radio"
                name={`${id}-way`}
                checked={way === w}
                onChange={() => {
                  setProblem(null)
                  setWay(w)
                }}
                data-past-way={w}
              />
              {t(WAY_KEYS[w])}
            </label>
          ))}
        </fieldset>
        {way === 'agent' && (
          <AgentWay
            client={client}
            orgId={orgId}
            projectId={projectId}
            data={data}
            busy={busy}
            problem={problemAt('agent')}
            reload={reload}
            onRead={(file) => void run('agent', async () => (await client.call('specs.pastVersions.read', { params, body: { fileId: file.id } }), null), (error) => readProblem(error))}
          />
        )}
        {way === 'source' && (
          <SourceWay
            client={client}
            orgId={orgId}
            projectId={projectId}
            kinds={manage.sourceKinds}
            busy={busy}
            problem={problemAt('source')}
            onList={(file) =>
              void run('source', async () => {
                const { proposed: found, already, tooNew } = await client.call('specs.pastVersions.fromSource', { params, body: { fileId: file.id } })
                return found > 0 ? { key: 'specs.pastVersions.source.found', values: { count: found } } : { key: already > 0 ? 'specs.pastVersions.source.already' : tooNew > 0 ? 'specs.pastVersions.source.tooNew' : 'specs.pastVersions.source.none' }
              })
            }
          />
        )}
        {way === 'hand' && <HandWay client={client} orgId={orgId} projectId={projectId} documentId={documentId} madeOn={madeOn} busy={busy} problem={problemAt('hand')} run={(change) => run('hand', change)} focus={focus} />}
      </div>
    </SettingsDialog>
  )
}

/** A refusal of ours has its own words, one of the agent's has the agent's. */
function readProblem(error: unknown): SpecsProblem {
  const ours = pastVersionProblem(error)
  return ours.key.startsWith('specs.pastVersions.') ? ours : agentProblem(error)
}

interface WayProps {
  client: PastVersionsClient
  orgId: string
  projectId: string
  busy: boolean
  problem: SpecsProblem | null
}

/** Finds a file by its name; `chosen` keeps it while the search goes on. */
export function FileChoiceList({ client, orgId, projectId, accept, chosen, start = '', empty, fault, onChoose }: Pick<WayProps, 'client' | 'orgId' | 'projectId'> & { accept?: Parameters<typeof fileChoices>[4]; chosen: FileChoice | null; start?: string; empty: string; fault: string | null; onChoose(file: FileChoice | null): void }) {
  const { t } = useTranslation()
  const [query, setQuery] = useState(start)
  const accepts = useRef(accept)
  const load = useMemo(() => (q: string) => fileChoices(client, { orgId, projectId }, q, t, accepts.current), [client, orgId, projectId, t])
  const files = useChoices(load, query)
  return (
    <ChoiceList
      name="file"
      searchLabel={t('specs.sources.add.fileSearch')}
      listLabel={t('specs.sources.add.fileList')}
      query={query}
      state={files.state}
      chosen={chosen?.id ?? null}
      empty={query.trim() ? t('specs.sources.add.nothing') : empty}
      fault={fault}
      onQuery={(q) => {
        setQuery(q)
        onChoose(null)
      }}
      onChoose={(fileId) => onChoose(files.state.items.find((f) => f.id === fileId) ?? null)}
      onRetry={files.retry}
    />
  )
}

function AgentWay({ client, orgId, projectId, data, busy, problem, reload, onRead }: WayProps & { data: PastVersionList; reload(): Promise<void>; onRead(file: FileChoice): void }) {
  const { t } = useTranslation()
  const [file, setFile] = useState<FileChoice | null>(null)
  const { enabled, readiness, job } = data.manage!.agent
  const orgSlug = (typeof window === 'undefined' ? null : projectOfPath(window.location.pathname))?.orgSlug ?? ''
  const last = readingWords(data)
  const tooNew = tooNewWords(data)
  if (!enabled) return <p className="text-label-sm text-foreground/70" data-past-agent="off">{t('specs.pastVersions.agent.off')}</p>
  if (!readiness.ready) return <div data-past-agent="not-ready"><AgentSetupCard client={client} orgId={orgId} orgSlug={orgSlug} readiness={readiness} onChanged={reload} /></div>
  return (
    <div className="flex min-w-0 flex-col gap-3" data-past-agent="ready">
      <p className="text-label-sm text-foreground/70">{t('specs.pastVersions.agent.about')}</p>
      <p role="status" className="text-label-sm" data-past-agent-job={job?.status ?? ''}>{isActive(job) ? t('specs.pastVersions.agent.reading') : last ? [last, tooNew].flatMap((w) => (w ? [t(w.key, w.values)] : [])).join(' ') : ''}</p>
      <JobInLine projectId={projectId} jobId={waitingJob(job)} onChanged={() => void reload()} client={client} />
      {job?.status === 'failed' && <JobTrouble projectId={projectId} errorCode={job.errorCode} at={job.createdAt} />}
      {!isActive(job) && (
        <>
          <FileChoiceList client={client} orgId={orgId} projectId={projectId} chosen={file} empty={t('specs.sources.add.noFiles')} fault={null} onChoose={setFile} />
          <PrimaryButton className="self-start" onClick={() => file && onRead(file)} disabled={busy || !file} data-past-agent-read="">{t('specs.pastVersions.agent.read')}</PrimaryButton>
        </>
      )}
      <SpecsProblemNotice problem={problem} />
    </div>
  )
}

function SourceWay({ client, orgId, projectId, kinds, busy, problem, onList }: WayProps & { kinds: readonly string[]; onList(file: FileChoice): void }) {
  const { t } = useTranslation()
  const [file, setFile] = useState<FileChoice | null>(null)
  return (
    <div className="flex min-w-0 flex-col gap-3" data-past-source="">
      <p className="text-label-sm text-foreground/70">{t('specs.pastVersions.source.about')}</p>
      <FileChoiceList client={client} orgId={orgId} projectId={projectId} accept={(f) => f.source !== null && kinds.includes(f.source.kind)} chosen={file} empty={t('specs.pastVersions.source.noFiles')} fault={null} onChoose={setFile} />
      <PrimaryButton className="self-start" onClick={() => file && onList(file)} disabled={busy || !file} data-past-source-list="">{t('specs.pastVersions.source.list')}</PrimaryButton>
      <SpecsProblemNotice problem={problem} />
    </div>
  )
}

function HandWay({ client, orgId, projectId, documentId, madeOn, busy, problem, run, focus }: WayProps & { documentId: string; madeOn: string; run(change: () => Promise<Words | null>): Promise<boolean>; focus(selector: string): void }) {
  const { t } = useTranslation()
  const { day } = useDays()
  const id = useId()
  const [draft, setDraft] = useState<Draft>(EMPTY_DRAFT)
  const [url, setUrl] = useState('')
  const [file, setFile] = useState<FileChoice | null>(null)
  const [tried, setTried] = useState(false)
  const at = useRef<HTMLDivElement>(null)
  const adding = useMemo(
    () => new Submitter((body: PastVersionFacts & { fileId: string | null; url: string | null }, idempotencyKey) => client.call('specs.pastVersions.add', { params: { orgId, documentId }, body }, { idempotencyKey })),
    [client, orgId, documentId],
  )
  const fault = draftFault(draft, madeOn, day)
  const link = url.trim()
  const badLink = link !== '' && !isProofUrl(link)
  const noProof = link === '' && !file
  const proofFault: ReactNode = noProof ? t('specs.pastVersions.errors.proofMissing') : badLink ? t('specs.pastVersions.errors.linkInvalid') : null

  async function add() {
    if (saysHalfDate(at.current)) return
    setTried(true)
    if (fault) return focus(`[data-past-hand] [data-past-field="${fault.field}"]`)
    if (proofFault) return focus('[data-past-hand-url]')
    const done = await run(async () => {
      const outcome = await adding.submit({ ...factsOf(draft), fileId: file?.id ?? null, url: link || null })
      if (outcome.kind === 'failed') throw outcome.error
      return { key: 'specs.pastVersions.taken', values: { count: 1 } }
    })
    if (!done) return
    // the next entry is often of the same file or page
    setDraft(EMPTY_DRAFT)
    setTried(false)
    focus('[data-past-hand] [data-past-field]')
  }

  return (
    <div ref={at} className="flex min-w-0 flex-col gap-3" data-past-hand="">
      <FactFields draft={draft} madeOn={madeOn} fault={tried && fault ? { field: fault.field, words: t(fault.key, fault.values) } : null} disabled={busy} change={(next) => setDraft((d) => ({ ...d, ...next }))} />
      <h4 className="text-label-sm font-medium">{t('specs.pastVersions.hand.proof')}</h4>
      <TextField
        id={`${id}-url`}
        type="url"
        label={t('specs.pastVersions.hand.link')}
        value={url}
        onChange={(e) => setUrl(e.target.value)}
        maxLength={2000}
        autoComplete="off"
        spellCheck={false}
        disabled={busy}
        error={tried && !fault && typeof proofFault === 'string' ? proofFault : undefined}
        data-past-hand-url=""
      />
      <FileChoiceList client={client} orgId={orgId} projectId={projectId} chosen={file} empty={t('specs.sources.add.noFiles')} fault={null} onChoose={setFile} />
      <PrimaryButton className="self-start" onClick={() => void add()} disabled={busy} data-past-hand-add="">{t('specs.pastVersions.hand.add')}</PrimaryButton>
      <SpecsProblemNotice problem={problem} />
    </div>
  )
}
