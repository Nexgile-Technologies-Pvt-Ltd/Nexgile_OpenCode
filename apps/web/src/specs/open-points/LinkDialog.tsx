/**
 * **What the point concerns** (REG-1): a spec or a document of the project, then, when the person wants it closer, one of
 * the spec's documents and a place in it (a criterion, a requirement, a heading). Three lists, each filled by the one
 * before; the whole spec is a fine answer.
 */
import { useEffect, useId, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { OpenPoint, OpenPointDetail, OpenPointLinkBody, ProjectDocumentSummary, Spec } from '@nexgile/platform-client'
import { exactAnchorId, sourceAnchorsOf, type SourceAnchor } from '@nexgile/spec-model/source-anchors'
import { PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import { documentsApart } from '../by-name'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { DOCUMENT_KIND_KEYS } from '../items/context-model'
import { placeName, shortened } from '../sources/model'
import { isNotTheirs, notRead } from '../components/choices'
import { SpecsNotRead } from '../components/lists-not-read'
import { SpecsProblemNotice } from '../components/parts'
import type { SpecsProblem } from '../specs-errors'
import { pointProblem, type PointProblem } from './model'
import { FIELD, type Place } from './parts'

/** The project's documents that belong to no spec and that a point can concern. */
const DOCUMENT_KINDS = [undefined, 'system_design', 'feature'] as const

/** A choice of the first list: `spec:<id>` or `document:<id>`. */
export function linkBody(target: string, documentId: string, anchor: string): OpenPointLinkBody | null {
  const [kind, id] = target.split(':')
  if (!id) return null
  if (kind === 'document') return { documentId: id, ...(anchor ? { anchor } : {}) }
  return documentId ? { documentId, ...(anchor ? { anchor } : {}) } : { specId: id }
}

type Places = { of: string; status: 'loading' | 'ready' | 'failed'; items: SourceAnchor[] }

export interface LinkDialogProps {
  client: SpecsClient
  at: Place
  projectId: string
  point: OpenPoint
  specs: readonly Spec[]
  onClose(): void
  onLinked(detail: OpenPointDetail): void
}

export function LinkDialog({ client, at, projectId, point, specs, onClose, onLinked }: LinkDialogProps) {
  const { t } = useTranslation()
  const id = useId()
  const [documents, setDocuments] = useState<readonly ProjectDocumentSummary[]>([])
  const [unread, setUnread] = useState<SpecsProblem | null>(null)
  const [round, setRound] = useState(0)
  const [target, setTarget] = useState('')
  const [documentId, setDocumentId] = useState('')
  const [anchor, setAnchor] = useState('')
  const [places, setPlaces] = useState<Places | null>(null)
  const [tried, setTried] = useState(false)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<PointProblem | null>(null)

  useEffect(() => {
    let live = true
    setUnread(null)
    // a list that cannot be read leaves out its documents, which is said; the specs are there all the same
    void Promise.allSettled(DOCUMENT_KINDS.map((kind) => client.call('specs.projectDocs.list', { params: { orgId: at.orgId, projectId }, query: kind ? { kind } : {} }))).then((lists) => {
      if (!live) return
      setDocuments(lists.flatMap((l) => (l.status === 'fulfilled' ? l.value.items : [])))
      setUnread(lists.flatMap((l) => (l.status === 'rejected' ? [notRead('documents', l.reason)] : [])).find((one) => !isNotTheirs(one)) ?? null)
    })
    return () => {
      live = false
    }
  }, [at.orgId, client, projectId, round])

  const spec = target.startsWith('spec:') ? specs.find((s) => s.id === target.slice(5)) : undefined
  const chosen = target.startsWith('document:') ? target.slice(9) : documentId
  const kind = spec ? spec.documents.find((d) => d.id === documentId)?.kind : documents.find((d) => d.id === chosen)?.kind

  useEffect(() => {
    setPlaces(null)
    if (!chosen || !kind) return
    let live = true
    setPlaces({ of: chosen, status: 'loading', items: [] })
    client.call('specs.document.get', { params: { orgId: at.orgId, documentId: chosen } }).then(
      (d) => live && setPlaces({ of: chosen, status: 'ready', items: sourceAnchorsOf(d.markdown, kind) }),
      () => live && setPlaces({ of: chosen, status: 'failed', items: [] }),
    )
    return () => {
      live = false
    }
  }, [at.orgId, chosen, client, kind])

  const there = useMemo(() => new Set(point.links.map((l) => (l.spec ? `spec:${l.spec.id}` : `${l.document?.id}:${l.anchor ?? ''}`))), [point.links])
  const body = linkBody(target, documentId, anchor)
  const already = body !== null && there.has(body.specId ? `spec:${body.specId}` : `${body.documentId}:${body.anchor ?? ''}`)
  const fault = !tried ? null : body === null ? t('specs.openPoints.link.missing') : already ? t('specs.openPoints.link.already') : null

  async function submit() {
    setTried(true)
    if (busy || body === null || already) return
    setBusy(true)
    setProblem(null)
    try {
      onLinked(await client.call('specs.openPoints.link', { params: { orgId: at.orgId, projectId, number: point.number }, body }))
    } catch (error) {
      setProblem(pointProblem(error))
      setBusy(false)
    }
  }
  const choose = (next: string) => {
    setTarget(next)
    setDocumentId('')
    setAnchor('')
    setProblem(null)
  }

  return (
    <SettingsDialog
      name="link-open-point"
      title={t('specs.openPoints.link.title', { key: point.key })}
      description={<p>{t('specs.openPoints.link.intro')}</p>}
      wide
      busy={busy}
      onClose={onClose}
      onSubmit={() => void submit()}
      actions={
        <>
          <SecondaryButton onClick={onClose} disabled={busy}>{t('specs.project.cancel')}</SecondaryButton>
          <PrimaryButton type="submit" disabled={busy} aria-disabled={busy} data-link-submit="">{t(busy ? 'specs.openPoints.saving' : 'specs.openPoints.link.submit')}</PrimaryButton>
        </>
      }
    >
      <div className="flex min-w-0 flex-col gap-4">
        <div className="flex min-w-0 flex-col gap-1">
          <label htmlFor={`${id}-target`} className="text-label-sm font-medium">{t('specs.openPoints.link.target')}</label>
          <select id={`${id}-target`} autoFocus value={target} disabled={busy} onChange={(e) => choose(e.target.value)} aria-invalid={fault ? true : undefined} aria-describedby={fault ? `${id}-fault` : undefined} className={FIELD} data-link-target="">
            <option value="">{t('specs.openPoints.link.choose')}</option>
            {specs.length > 0 && <optgroup label={t('specs.openPoints.link.specs')}>{specs.map((s) => <option key={s.id} value={`spec:${s.id}`}>{s.title}</option>)}</optgroup>}
            {documents.length > 0 && <optgroup label={t('specs.openPoints.link.documents')}>{Array.from(documentsApart(documents), ([key, title]) => <option key={key} value={`document:${key}`}>{title}</option>)}</optgroup>}
          </select>
          {fault && <p id={`${id}-fault`} role="alert" className="text-label-sm text-destructive">{fault}</p>}
          <SpecsNotRead client={client} orgId={at.orgId} projectId={projectId} />
          <SpecsProblemNotice problem={unread} onRetry={() => setRound((n) => n + 1)} />
        </div>
        {spec && (
          <div className="flex min-w-0 flex-col gap-1">
            <label htmlFor={`${id}-document`} className="text-label-sm font-medium">{t('specs.openPoints.link.document')}</label>
            <select id={`${id}-document`} value={documentId} disabled={busy} onChange={(e) => { setDocumentId(e.target.value); setAnchor(''); setProblem(null) }} className={FIELD} data-link-document="">
              <option value="">{t('specs.openPoints.link.wholeSpec')}</option>
              {spec.documents.map((d) => <option key={d.id} value={d.id}>{DOCUMENT_KIND_KEYS[d.kind] ? t(DOCUMENT_KIND_KEYS[d.kind]!) : d.kind}</option>)}
            </select>
          </div>
        )}
        {chosen && places?.of === chosen && (
          <div className="flex min-w-0 flex-col gap-1">
            <label htmlFor={`${id}-place`} className="text-label-sm font-medium">{t('specs.openPoints.link.place')}</label>
            <select id={`${id}-place`} value={anchor} disabled={busy || places.status !== 'ready'} onChange={(e) => { setAnchor(e.target.value); setProblem(null) }} className={FIELD} data-link-place={places.status}>
              <option value="">{t(places.status === 'loading' ? 'specs.project.loading' : 'specs.openPoints.link.wholeDocument')}</option>
              {places.items.map((p) => (
                <option key={p.id} value={exactAnchorId(p)}>{p.kind === 'heading' ? placeName({ ...p, text: shortened(p.text, 80) }, t) : `${placeName(p, t)}: ${shortened(p.text, 80)}`}</option>
              ))}
            </select>
            {places.status === 'failed' && <p className="text-label-sm text-foreground/70">{t('specs.openPoints.link.noPlaces')}</p>}
          </div>
        )}
        <SpecsProblemNotice problem={problem} />
      </div>
    </SettingsDialog>
  )
}
