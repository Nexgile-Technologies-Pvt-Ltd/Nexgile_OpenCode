/** Drafts from a file (ONT-6): what `draft-map` found in a database, in the description of a service or in documents, for the review. */
import { useEffect, useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { createIdempotencyKey, StudioMapDrafts, type StudioMapDrafted } from '@nexgile/platform-client'
import { formatNumber } from '../../format'
import { Notice, PrimaryButton } from '../../pages/page-parts'
import type { StudioClient } from '../home-store'
import { NOBODY, OwnerChoice, ownerOf } from './OwnerChoice'
import { FIELD, LABEL, Problem } from './parts'

const isGroup = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)

/** The drafts of the file that `draft-map` wrote. Null: it is no such file, or there are too many or too long ones in it. */
export function draftsOf(text: string): StudioMapDrafts | null {
  let file: unknown
  try {
    file = JSON.parse(text)
  } catch {
    return null
  }
  if (!isGroup(file) || !Array.isArray(file.entries)) return null
  const programs = new Set<string>()
  const entries = file.entries.map((entry: unknown) => {
    const { kind, content, open, writtenBy } = isGroup(entry) ? entry : {}
    if (isGroup(writtenBy) && writtenBy.kind === 'program' && typeof writtenBy.name === 'string') programs.add(writtenBy.name)
    return { kind, content, ...(open !== undefined && { open }) }
  })
  // the name of the program that found them, and of the command when there were several
  const [from = 'draft-map', ...others] = programs
  const { success, data } = StudioMapDrafts.safeParse({ from: others.length > 0 ? 'draft-map' : from, entries })
  return success ? data : null
}

/** The program that writes such a file (docs/agents/business-map.md). */
const COMMAND = 'agent-runtime draft-map --out map.json'
const COUNTS = ['added', 'updated', 'proposed', 'unchanged', 'stayRemoved', 'withoutSource', 'notReadable'] as const

/** How many of them do not say who is responsible, and how many do not say when they hold. No program can know either. */
export function missingIn({ entries }: StudioMapDrafts): { owner: number; days: number } {
  const without = (field: string) => entries.filter(({ content }) => content[field] === undefined).length
  return { owner: without('owner'), days: without('valid') }
}

type Days = { from: string; until: string }
/** What is wrong with the days that the person typed, as the key of a text. Nothing typed is right. */
export function daysProblem({ from, until }: Days): 'studio.map.drafts.standing.firstMissing' | 'studio.map.drafts.standing.lastBeforeFirst' | null {
  if (until !== '' && from === '') return 'studio.map.drafts.standing.firstMissing'
  return until !== '' && until < from ? 'studio.map.drafts.standing.lastBeforeFirst' : null
}

export function DraftsPage({ client, params, roles, onDone }: { client: StudioClient; params: { orgId: string; projectId: string }; /** Roles that entries of this map belong to. */ roles: readonly string[]; onDone(): void }) {
  const { t } = useTranslation()
  const id = useId()
  const [file, setFile] = useState<{ name: string; drafts: StudioMapDrafts | null; key: string } | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<unknown>(null)
  const [report, setReport] = useState<StudioMapDrafted | null>(null)
  const [to, setTo] = useState(NOBODY)
  const [days, setDays] = useState<Days>({ from: '', until: '' })
  const [wrong, setWrong] = useState<{ owner: string | null; days: string | null }>({ owner: null, days: null })
  const heading = useRef<HTMLHeadingElement>(null)
  useEffect(() => heading.current?.focus(), [])
  const choose = async (chosen: File | undefined) => {
    setReport(null)
    setError(null)
    setFile(null)
    if (!chosen) return
    const drafts = draftsOf(await chosen.text())
    setFile({ name: chosen.name, drafts, key: createIdempotencyKey() })
  }
  // other words are another request, also when the one before did not come through
  const say = (change: () => void) => {
    change()
    setWrong({ owner: null, days: null })
    setFile((now) => now && { ...now, key: createIdempotencyKey() })
  }
  const send = async () => {
    if (!file?.drafts || busy) return
    const chosen = ownerOf(to)
    const problem = daysProblem(days)
    const problems = {
      owner: chosen === 'wrong' ? t('studio.map.give.roleWrong') : chosen === 'missing' && to.to === 'person' ? t('studio.map.give.personMissing') : null,
      days: problem && t(problem),
    }
    setWrong(problems)
    if (problems.owner !== null || problems.days !== null) return
    setBusy(true)
    setError(null)
    try {
      setReport(await client.call('studio.map.drafts', { params, body: { ...file.drafts, ...(typeof chosen === 'object' && chosen), ...(days.from !== '' && { valid: { from: days.from, until: days.until || null } }) } }, { idempotencyKey: file.key }))
      setFile(null)
      onDone()
    } catch (caught) {
      setError(caught)
    }
    setBusy(false)
  }
  const missing = file?.drafts ? missingIn(file.drafts) : { owner: 0, days: 0 }
  return (
    <section aria-labelledby={`${id}-title`} className="flex min-w-0 max-w-2xl flex-col gap-4 p-4 text-label" data-map-drafts="">
      <h2 id={`${id}-title`} ref={heading} tabIndex={-1} className="text-label-lg font-semibold outline-none">{t('studio.map.drafts.title')}</h2>
      <p>{t('studio.map.drafts.about')}</p>
      <div className="flex min-w-0 flex-col gap-1">
        <label htmlFor={`${id}-file`} className="text-label-sm font-medium">{t('studio.map.drafts.file')}</label>
        <input id={`${id}-file`} type="file" accept=".json,application/json" disabled={busy} onChange={(event) => void choose(event.target.files?.[0])} aria-describedby={`${id}-hint`} className="max-w-full min-w-0 rounded-md text-label-sm outline-none file:me-3 file:cursor-pointer file:rounded-md file:border file:border-solid file:border-[color:var(--border-control)] file:bg-raised file:px-3 file:py-1.5 file:font-medium focus-visible:ring-2 focus-visible:ring-accent" />
        <p id={`${id}-hint`} className="text-label-sm text-secondary">{t('studio.map.drafts.hint')} <code dir="ltr" className="wrap-anywhere">{COMMAND}</code></p>
      </div>
      {file && !file.drafts && <Notice>{t('studio.map.drafts.noDrafts', { name: file.name })}</Notice>}
      {file?.drafts && (
        <form onSubmit={(event) => { event.preventDefault(); void send() }} aria-labelledby={`${id}-title`} noValidate className="flex min-w-0 flex-col gap-4">
          <p role="status">{t('studio.map.drafts.found', { count: file.drafts.entries.length, number: formatNumber(file.drafts.entries.length) })}</p>
          {(missing.owner > 0 || missing.days > 0) && (
            <section aria-labelledby={`${id}-standing`} className="flex min-w-0 flex-col gap-3 rounded-md border border-border p-3" data-drafts-standing="">
              <h3 id={`${id}-standing`} className="text-label font-semibold">{t('studio.map.drafts.standing.title')}</h3>
              <ul className="flex list-disc flex-col gap-1 ps-5">
                {missing.owner > 0 && <li data-drafts-without="owner">{t('studio.map.drafts.standing.noOwner', { count: missing.owner, number: formatNumber(missing.owner) })}</li>}
                {missing.days > 0 && <li data-drafts-without="days">{t('studio.map.drafts.standing.noDays', { count: missing.days, number: formatNumber(missing.days) })}</li>}
              </ul>
              <p>{t('studio.map.drafts.standing.about')}</p>
              <OwnerChoice legend={t('studio.map.drafts.standing.who')} value={to} onChange={(value) => say(() => setTo(value))} problem={wrong.owner} client={client} orgId={params.orgId} roles={roles} busy={busy} />
              <div className="grid min-w-0 gap-4 sm:grid-cols-2">
                {(['from', 'until'] as const).map((name) => (
                  <div key={name} className="flex min-w-0 flex-col gap-1">
                    <label htmlFor={`${id}-${name}`} className={LABEL}>{t(`studio.map.change.${name}`)}</label>
                    <input id={`${id}-${name}`} type="date" value={days[name]} disabled={busy} aria-invalid={wrong.days !== null || undefined} aria-describedby={[name === 'until' ? `${id}-until-hint` : '', wrong.days ? `${id}-days-problem` : ''].filter(Boolean).join(' ') || undefined} onChange={({ target }) => say(() => setDays({ ...days, [name]: target.value }))} className={`${FIELD} h-9 w-full`} data-drafts-day={name} />
                    {name === 'until' && <p id={`${id}-until-hint`} className="text-label-sm text-secondary">{t('studio.map.change.untilHint')}</p>}
                  </div>
                ))}
              </div>
              {wrong.days && <p id={`${id}-days-problem`} role="alert" className="text-label-sm text-destructive">{wrong.days}</p>}
            </section>
          )}
          <div><PrimaryButton type="submit" disabled={busy} data-send-drafts="">{t(busy ? 'studio.map.drafts.sending' : 'studio.map.drafts.send')}</PrimaryButton></div>
        </form>
      )}
      <Problem error={error} />
      {report && (
        <div role="status" className="flex min-w-0 flex-col gap-2 rounded-md border border-border p-3" data-drafts-report="">
          <p className="font-medium">{t('studio.map.drafts.done')}</p>
          <ul className="flex list-disc flex-col gap-1 ps-5">
            {COUNTS.filter((name) => report[name] > 0).map((name) => <li key={name} data-drafts-count={name}>{t(`studio.map.drafts.count.${name}`, { count: report[name], number: formatNumber(report[name]) })}</li>)}
          </ul>
          {report.sameNames.length > 0 && (
            <>
              <p>{t('studio.map.drafts.sameNames')}</p>
              <ul className="flex list-disc flex-col gap-1 ps-5">{report.sameNames.map(({ kind, name, ids }) => <li key={`${kind}/${name}`} dir="auto" className="wrap-anywhere">{t('studio.map.drafts.sameName', { name, ids: ids.join(', ') })}</li>)}</ul>
            </>
          )}
        </div>
      )}
    </section>
  )
}
