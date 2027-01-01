/**
 * **Update from the code** (MAP-2): the platform reads the connected repositories and suggests in the design documents what the map does not
 * have. One request at a time; the answer stays under the bar until somebody closes it, with a link to where the suggestions wait.
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { LoaderCircle, X } from 'lucide-react'
import type { DesignMap, DesignMapDocument, DesignMapFromCode } from '@nexgile/platform-client'
import { formatList } from '../../format'
import { ShellLink, SpecsProblemNotice } from '../components/parts'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { projectSettingsPath, suggestionHref } from '../paths'
import { specsProblem, type SpecsProblem } from '../specs-errors'
import { Submitter } from '../submission'
import { documentHref } from './MapTree'

export interface CodeReading {
  isRunning: boolean
  answer: DesignMapFromCode | null
  problem: SpecsProblem | null
  run(): void
  close(): void
}

const NOTHING = { isRunning: false, answer: null, problem: null } as const

export function useCodeReading(client: Pick<SpecsClient, 'call'>, orgId: string, projectId: string, onDone: () => void): CodeReading {
  const [state, setState] = useState<Pick<CodeReading, 'isRunning' | 'answer' | 'problem'>>(NOTHING)
  const submitter = useMemo(() => new Submitter<null, DesignMapFromCode>((_, idempotencyKey) => client.call('specs.designMap.fromCode', { params: { orgId, projectId } }, { idempotencyKey })), [client, orgId, projectId])
  const latest = useRef({ onDone, isThere: true })
  latest.current.onDone = onDone
  useEffect(() => {
    const now = latest.current
    now.isThere = true
    return () => {
      now.isThere = false
    }
  }, [])
  return useMemo(() => ({
    ...state,
    run: () => {
      if (submitter.busy) return
      setState({ ...NOTHING, isRunning: true })
      void submitter.submit(null).then((outcome) => {
        if (!latest.current.isThere || outcome.kind === 'busy') return
        setState({ isRunning: false, answer: outcome.kind === 'done' ? outcome.value : null, problem: outcome.kind === 'failed' ? specsProblem(outcome.error) : null })
        if (outcome.kind === 'done') latest.current.onDone()
      })
    },
    close: () => setState((was) => (was.isRunning ? was : NOTHING)),
  }), [state, submitter])
}

interface ReadingLine {
  key: string
  values?: Record<string, string | number>
}
/** What an answer says: a sentence for each thing it found. */
export function readingLines(answer: DesignMapFromCode): ReadingLine[] {
  const { broken = [], hidden = 0 } = answer
  const hasRepository = answer.read + answer.notRead.length + hidden > 0
  if (!hasRepository) return [{ key: 'specs.designMap.fromCode.noRepository' }]
  // what waits or was rejected was found too, and the lines below say so
  const isAll = answer.waiting + answer.rejected === 0
  const lines: Array<ReadingLine | false> = [
    answer.suggested.length > 0 && { key: 'specs.designMap.fromCode.suggested', values: { count: answer.suggested.length } },
    answer.suggested.length === 0 && answer.read > 0 && (isAll || answer.known > 0) && { key: !isAll ? 'specs.designMap.fromCode.partly' : answer.known > 0 ? 'specs.designMap.fromCode.upToDate' : 'specs.designMap.fromCode.nothing', values: { count: answer.known } },
    answer.waiting > 0 && { key: 'specs.designMap.fromCode.waiting', values: { count: answer.waiting } },
    answer.rejected > 0 && { key: 'specs.designMap.fromCode.rejected', values: { count: answer.rejected } },
    answer.notRead.length > 0 && { key: 'specs.designMap.fromCode.notRead', values: { names: formatList(answer.notRead.map((r) => r.fullName)) } },
    hidden > 0 && { key: 'specs.designMap.fromCode.hidden', values: { count: hidden } },
    broken.length > 0 && { key: 'specs.designMap.fromCode.broken', values: { count: broken.length, names: formatList(broken.map((b) => b.path)) } },
    answer.more && { key: 'specs.designMap.fromCode.more' },
  ]
  return lines.filter((line) => line !== false)
}

/** Every document the map knows, by its id. */
export function documentsOf(system: DesignMap | null): ReadonlyMap<string, DesignMapDocument> {
  return new Map(system ? [...system.boxes.flatMap((b) => b.documents), ...system.features.map((f) => f.document), ...system.others, ...system.documents].map((d) => [d.id, d]) : [])
}

/** The ways to the suggestions of each text: the first one's review leads to the others. */
export function WaitingLinks({ waiting, at }: { waiting: DesignMap['waiting']; at: { orgSlug: string; projectKey: string } }) {
  const { t } = useTranslation()
  return (
    <ul>
      {waiting.map(({ document, suggestionId, count }) => {
        const href = documentHref(at, document)
        return href && <li key={document.id}><ShellLink href={suggestionHref(href, suggestionId)} className="pointer-coarse:flex pointer-coarse:min-h-11 pointer-coarse:items-center" data-map-waiting-in={document.id}>{t('specs.designMap.fromCode.read', { title: document.title, count })}</ShellLink></li>
      })}
    </ul>
  )
}

/** What a map says of the suggestions that wait in its texts: nothing of them is drawn yet. */
export function Waiting({ waiting, at }: { waiting: DesignMap['waiting']; at: { orgSlug: string; projectKey: string } }) {
  const { t } = useTranslation()
  return (
    <div data-map-waiting={waiting.reduce((n, w) => n + w.count, 0)}>
      <p>{t('specs.designMap.waiting', { count: waiting.reduce((n, w) => n + w.count, 0) })}</p>
      <WaitingLinks waiting={waiting} at={at} />
    </div>
  )
}

export function CodeReadingCard({ reading, at, system, mayConnect }: { reading: CodeReading; at: { orgSlug: string; projectKey: string }; system: DesignMap | null; mayConnect: boolean }) {
  const { t } = useTranslation()
  const { isRunning, answer, problem, run, close } = reading
  if (isRunning) return <p role="status" className="frame-said" data-action-waits="" data-map-code-reading=""><LoaderCircle aria-hidden="true" /><span>{t('specs.designMap.fromCode.running')}</span></p>
  if (!answer && !problem) return null
  const documents = new Map([...documentsOf(system), ...(answer?.document ? [[answer.document.id, answer.document] as const] : [])])
  /** The first suggestion of each document: its review leads to the others. */
  const waits = [...Map.groupBy(answer?.suggested ?? [], (s) => s.documentId)].flatMap(([id, list]) => {
    const document = documents.get(id)
    const href = document && documentHref(at, document)
    return document && href ? [{ id, title: document.title, count: list.length, href: suggestionHref(href, list[0]!.suggestionId) }] : []
  })
  return (
    <div role={problem ? 'alert' : 'status'} className="frame-said map-said" data-map-code-said={answer ? answer.suggested.length : 'failed'}>
      <div>
        {problem && <SpecsProblemNotice problem={problem} onRetry={problem.retryable ? run : undefined} />}
        {answer && readingLines(answer).map((line) => <p key={line.key} data-map-code-line={line.key.split('.').at(-1)}>{t(line.key, line.values)}</p>)}
        {answer && answer.waiting > 0 && waits.length === 0 && system && system.waiting.length > 0 && <WaitingLinks waiting={system.waiting} at={at} />}
        {waits.length > 0 && <ul>{waits.map((w) => <li key={w.id}><ShellLink href={w.href} data-map-code-document={w.id}>{t('specs.designMap.fromCode.read', { title: w.title, count: w.count })}</ShellLink></li>)}</ul>}
        {answer && answer.read + answer.notRead.length + (answer.hidden ?? 0) === 0 && mayConnect && <p><ShellLink href={projectSettingsPath(at.orgSlug, at.projectKey, 'repositories')} data-map-connect="">{t('specs.designMap.fromCode.connect')}</ShellLink></p>}
      </div>
      <button type="button" aria-label={t('specs.frame.closeMessage')} title={t('specs.frame.closeMessage')} onClick={close} data-map-said-close=""><X aria-hidden="true" /></button>
    </div>
  )
}
