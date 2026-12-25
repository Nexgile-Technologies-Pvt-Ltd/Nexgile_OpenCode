/** Drafts from a file (ONT-6): what `draft-map` found in a database, in the description of a service or in documents, for the review. */
import { useEffect, useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { createIdempotencyKey, StudioMapDrafts, type StudioMapDrafted } from '@nexgile/platform-client'
import { formatNumber } from '../../format'
import { Notice, PrimaryButton } from '../../pages/page-parts'
import type { StudioClient } from '../home-store'
import { Problem } from './parts'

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

/** The program that writes such a file (docs/agents/ontology-sql.md). */
const COMMAND = 'agent-runtime draft-map --out map.json'
const COUNTS = ['added', 'updated', 'proposed', 'unchanged', 'stayRemoved', 'withoutSource', 'notReadable'] as const

export function DraftsPage({ client, params, onDone }: { client: StudioClient; params: { orgId: string; projectId: string }; onDone(): void }) {
  const { t } = useTranslation()
  const id = useId()
  const [file, setFile] = useState<{ name: string; drafts: StudioMapDrafts | null; key: string } | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<unknown>(null)
  const [report, setReport] = useState<StudioMapDrafted | null>(null)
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
  const send = async () => {
    if (!file?.drafts || busy) return
    setBusy(true)
    setError(null)
    try {
      setReport(await client.call('studio.map.drafts', { params, body: file.drafts }, { idempotencyKey: file.key }))
      setFile(null)
      onDone()
    } catch (caught) {
      setError(caught)
    }
    setBusy(false)
  }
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
        <div className="flex min-w-0 flex-wrap items-center gap-3">
          <p role="status">{t('studio.map.drafts.found', { count: file.drafts.entries.length, number: formatNumber(file.drafts.entries.length) })}</p>
          <PrimaryButton onClick={() => void send()} disabled={busy} data-send-drafts="">{t(busy ? 'studio.map.drafts.sending' : 'studio.map.drafts.send')}</PrimaryButton>
        </div>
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
