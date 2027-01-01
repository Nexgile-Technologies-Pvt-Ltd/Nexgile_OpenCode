/**
 * A file for the map: drafts that `draft-map` found in a database, in the description of a service or in documents (ONT-6), or what
 * `check-map` and `map check` said about the entries (#1460).
 */
import { useEffect, useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { createIdempotencyKey, STUDIO_MAP_LEFT_OUT, type StudioMapChecked, type StudioMapDrafted } from '@nexgile/platform-client'
import { formatDateTime, formatNumber } from '../../format'
import { Notice, PrimaryButton } from '../../pages/page-parts'
import { SaidHere } from '../changes/parts'
import type { StudioClient } from '../home-store'
import { usePress } from '../meanwhile'
import { useNameInTitle } from '../project/title'
import { DraftsStanding, useStanding } from './DraftsStanding'
import { kindWord } from './entry-words'
import { readMapFile, type MapFile } from './map-file'
import { mapProblem } from './map-words'
import { Problem } from './parts'

/** The programs that write such a file (docs/agents/ontology-sql.md, docs/agents/map-checks.md). */
const COMMANDS = { drafts: 'agent-runtime draft-map --out map.json', checks: 'agent-runtime check-map my-package --results results.json' } as const
const DRAFTED = ['added', 'updated', 'proposed', 'unchanged', 'stayRemoved', 'withoutSource', 'notReadable'] as const
const CHECKED = ['passed', 'failed', 'notKnown'] as const

type Report = { kind: 'drafts'; said: StudioMapDrafted } | { kind: 'checks'; said: StudioMapChecked }

export function FilePage({ client, params, roles, onDone }: { client: StudioClient; params: { orgId: string; projectId: string }; /** Roles that entries of this map belong to. */ roles: readonly string[]; onDone(): void }) {
  const { t } = useTranslation()
  const id = useId()
  const [file, setFile] = useState<{ name: string; found: MapFile | null; key: string } | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<unknown>(null)
  const [report, setReport] = useState<Report | null>(null)
  const standing = useStanding(() => setFile((now) => now && { ...now, key: createIdempotencyKey() }))
  const heading = useRef<HTMLHeadingElement>(null)
  useEffect(() => heading.current?.focus(), [])
  useNameInTitle(t('studio.map.file.title'))
  const press = usePress(mapProblem)
  /** Counts the files that were chosen. */
  const turn = useRef(0)
  const choose = async (chosen: File | undefined) => {
    setReport(null)
    setError(null)
    setFile(null)
    const mine = ++turn.current
    if (!chosen) return
    const found = readMapFile(await chosen.text())
    // a small file that was chosen after a large one is read before it
    if (mine !== turn.current) return
    setFile({ name: chosen.name, found, key: createIdempotencyKey() })
  }
  const send = async () => {
    if (!file?.found || busy) return
    const { found: { kind, body }, key: idempotencyKey } = file
    const more = kind === 'drafts' ? standing.read(body) : {}
    if (more === null) return
    const now = press()
    setBusy(true)
    setError(null)
    try {
      setReport(kind === 'drafts'
        ? { kind, said: await client.call('studio.map.drafts', { params, body: { ...body, ...more } }, { idempotencyKey }) }
        : { kind, said: await client.call('studio.map.checks', { params, body }, { idempotencyKey }) })
      setFile(null)
      onDone()
    } catch (caught) {
      setError(caught)
      now.failed(caught)
    }
    setBusy(false)
  }
  const found = file?.found
  const numbers = found && { count: found.body.entries.length, number: formatNumber(found.body.entries.length) }
  return (
    <section aria-labelledby={`${id}-title`} className="flex min-w-0 max-w-2xl flex-col gap-4 p-4 text-label" data-map-drafts="">
      <h2 id={`${id}-title`} ref={heading} tabIndex={-1} className="text-label-lg font-semibold outline-none">{t('studio.map.file.title')}</h2>
      <p>{t('studio.map.file.about')}</p>
      <div className="flex min-w-0 flex-col gap-1">
        <label htmlFor={`${id}-file`} className="text-label-sm font-medium">{t('studio.map.file.label')}</label>
        <input id={`${id}-file`} type="file" accept=".json,application/json" disabled={busy} onChange={(event) => void choose(event.target.files?.[0])} aria-describedby={`${id}-hint`} className="max-w-full min-w-0 rounded-md text-label-sm outline-none file:me-3 file:cursor-pointer file:rounded-md file:border file:border-solid file:border-[color:var(--border-control)] file:bg-raised file:px-3 file:py-1.5 file:font-medium focus-visible:ring-2 focus-visible:ring-accent" />
        <dl id={`${id}-hint`} className="flex min-w-0 flex-col gap-1 text-label-sm text-secondary">
          {(['drafts', 'checks'] as const).map((kind) => (
            <div key={kind} className="min-w-0">
              <dt className="inline">{t(`studio.map.file.command.${kind}`)}</dt>{' '}
              <dd className="inline"><code dir="ltr" className="wrap-anywhere">{COMMANDS[kind]}</code></dd>
            </div>
          ))}
        </dl>
      </div>
      {file && !found && <Notice>{t('studio.map.file.notReadable', { name: file.name })}</Notice>}
      <SaidHere isResult>
        {found && numbers && <p data-file-found={found.kind}>{found.kind === 'drafts' ? t('studio.map.drafts.found', numbers) : t('studio.map.results.found', { ...numbers, time: formatDateTime(found.body.at) })}</p>}
      </SaidHere>
      {found && (
        <form onSubmit={(event) => { event.preventDefault(); void send() }} aria-labelledby={`${id}-title`} noValidate className="flex min-w-0 flex-col gap-4">
          {found.kind === 'drafts' && <DraftsStanding drafts={found.body} standing={standing} client={client} orgId={params.orgId} roles={roles} busy={busy} />}
          <div><PrimaryButton type="submit" disabled={busy} data-send-file={found.kind}>{t(busy ? 'studio.map.file.sending' : 'studio.map.file.send')}</PrimaryButton></div>
        </form>
      )}
      <Problem error={error} />
      <SaidHere isResult>
        {report?.kind === 'drafts' && <Drafted said={report.said} />}
        {report?.kind === 'checks' && <Checked said={report.said} />}
      </SaidHere>
    </section>
  )
}

const BOX = 'flex min-w-0 flex-col gap-2 rounded-md border border-border p-3'
const LIST = 'flex min-w-0 list-disc flex-col gap-1 ps-5'

/** What the map says after drafts came in. The page "Take in a service" shows it too. */
export function Drafted({ said }: { said: StudioMapDrafted }) {
  const { t } = useTranslation()
  return (
    <div className={BOX} data-file-report="drafts">
      <p className="font-medium">{t('studio.map.drafts.done')}</p>
      <ul className={LIST}>
        {DRAFTED.filter((name) => said[name] > 0).map((name) => <li key={name} data-file-count={name}>{t(`studio.map.drafts.count.${name}`, { count: said[name], number: formatNumber(said[name]) })}</li>)}
      </ul>
      {said.sameNames.length > 0 && (
        <>
          <p>{t('studio.map.drafts.sameNames')}</p>
          <ul className={LIST}>{said.sameNames.map(({ kind, name, ids }) => <li key={`${kind}/${name}`} dir="auto" className="wrap-anywhere">{t('studio.map.drafts.sameName', { name, ids: ids.join(', ') })}</li>)}</ul>
        </>
      )}
    </div>
  )
}

/** Exported for its tests. */
export function Checked({ said }: { said: StudioMapChecked }) {
  const { t } = useTranslation()
  const { leftOut, notTaken } = said
  const taken = CHECKED.filter((name) => said[name] > 0)
  return (
    <div className={BOX} data-file-report="checks">
      <p className="font-medium">{t(taken.length > 0 ? 'studio.map.results.done' : 'studio.map.results.nothing')}</p>
      {taken.length > 0 && <ul className={LIST}>{taken.map((name) => <li key={name} data-file-count={name}>{t(`studio.map.results.count.${name}`, { count: said[name], number: formatNumber(said[name]) })}</li>)}</ul>}
      {STUDIO_MAP_LEFT_OUT.map((why) => {
        const names = notTaken.filter((one) => one.why === why)
        return names.length === 0 ? null : (
          <div key={why} className="min-w-0" data-file-left-out={why}>
            <p>{t(`studio.map.results.leftOut.${why}`)}</p>
            <ul className={LIST}>{names.map(({ kind, id }) => <li key={`${kind}/${id}`} className="wrap-anywhere">{kindWord(t, kind)} <span dir="auto">{id}</span></li>)}</ul>
          </div>
        )
      })}
      {leftOut > notTaken.length && <p data-file-left-out="more">{t('studio.map.results.leftOut.more', { count: leftOut - notTaken.length, number: formatNumber(leftOut - notTaken.length) })}</p>}
    </div>
  )
}
