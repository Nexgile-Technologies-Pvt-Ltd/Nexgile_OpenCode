/**
 * **Add a proof** in a control's dialog (SCP-7): a link, a document of the project or a file, each with the last day it is
 * good. The proof is stored first and its file follows as an attachment of it; when the file is refused, the proof goes
 * again, so nothing is left that proves nothing. The fields stand in the dialog's own form: Enter adds the proof.
 */
import { useId, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { CONTROL_PROOF_KINDS, createIdempotencyKey, type Control, type ControlProofKind, type CreateControlProofBody } from '@nexgile/platform-client'
import { saysHalfDate } from '@nexgile/ui/half-dates'
import { PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { FILE_ACCEPT } from '../comments/CommentAttachments'
import { SpecsProblemNotice } from '../components/parts'
import { demandsProblem, type DemandsProblem } from '../demands/model'
import { describedBy, FIELD, Labelled, SELECT, type DemandsClient } from '../demands/parts'
import { AttachmentUploadError, attachmentFailureKey, uploadAttachment } from '../editor/attachments/upload'
import { useOneAction } from '../hooks/useOneAction'
import { ChoiceList, useChoices } from '../sources/SourceTarget'
import { documentChoices } from '../sources/choices'
import { Submitter } from '../submission'
import { documentName, lastDay, NO_PROOF, proofBody, proofFault, PROOF_KIND_KEYS, proofTitle, todayUtc, type ProofForm } from './model'

export interface ControlParams {
  orgId: string
  projectId: string
  listId: string
  demandId: string
}

const problemOf = (error: unknown): DemandsProblem => (error instanceof AttachmentUploadError ? { key: attachmentFailureKey(error.reason) } : demandsProblem(error))

export function ProofFields({ client, params, onAdded, onClose, upload = uploadAttachment }: { client: DemandsClient; params: ControlParams; onAdded(control: Control | null): void; onClose(): void; upload?: typeof uploadAttachment }) {
  const { t } = useTranslation()
  const id = useId()
  const [form, setForm] = useState<ProofForm>(NO_PROOF)
  const [tried, setTried] = useState(false)
  const { busy, problem, setProblem, run } = useOneAction(problemOf)
  const submitter = useMemo(() => new Submitter((body: CreateControlProofBody, idempotencyKey) => client.call('specs.controlProofs.create', { params, body }, { idempotencyKey })), [client, params])
  const file = useRef<HTMLInputElement>(null)
  const today = todayUtc()
  const fault = tried ? proofFault(form, today) : null
  const faultOf = (field: string) => (fault?.field === field ? t(fault.key, fault.values) : null)
  const change = (next: Partial<ProofForm>) => {
    setProblem(null)
    // another kind of proof has other fields: nobody left these empty yet
    if (next.kind) setTried(false)
    setForm((f) => ({ ...f, ...next }))
  }
  const add = () => {
    setTried(true)
    const wrong = proofFault(form, todayUtc())
    if (saysHalfDate(document.getElementById(`${id}-goodUntil`))) return
    if (wrong) return document.getElementById(`${id}-${wrong.field}`)?.focus()
    void run(async () => {
      const outcome = await submitter.submit(proofBody(form))
      if (outcome.kind === 'failed') throw outcome.error
      if (outcome.kind === 'busy') return
      const { proofId, control } = outcome.value
      if (form.kind !== 'file') return onAdded(control)
      try {
        await upload({ client }, { orgId: params.orgId, projectId: params.projectId, targetType: 'control_proof', targetId: proofId }, form.file!, { idempotencyKey: createIdempotencyKey() })
      } catch (error) {
        // a file that is still being checked is there soon; any other failure takes the proof back
        if (error instanceof AttachmentUploadError && error.reason === 'stillChecking') return onAdded(null)
        await client.call('specs.controlProofs.delete', { params: { ...params, proofId } }).catch(() => undefined)
        throw error
      }
      onAdded(null)
    })
  }
  const enter = (event: KeyboardEvent<HTMLElement>) => {
    if (event.key !== 'Enter' || !(event.target instanceof HTMLInputElement) || event.target.type === 'file') return
    event.preventDefault()
    // Enter in the search for a document searches
    if (event.target.type !== 'search') add()
  }
  const titleHint = form.kind === 'link' ? null : t('specs.controls.proof.titleHint')
  return (
    <div className="flex min-w-0 flex-col gap-3 rounded-md border border-border p-3" role="group" aria-label={t('specs.controls.proof.add')} onKeyDown={enter} data-proof-form={form.kind}>
      <Labelled id={`${id}-kind`} label={t('specs.controls.proof.what')}>
        <select id={`${id}-kind`} autoFocus className={`${SELECT} w-fit`} value={form.kind} disabled={busy} onChange={(event) => change({ kind: event.target.value as ControlProofKind })} data-proof-field="kind">
          {CONTROL_PROOF_KINDS.map((k) => <option key={k} value={k}>{t(PROOF_KIND_KEYS[k])}</option>)}
        </select>
      </Labelled>
      {form.kind === 'link' && (
        <Labelled id={`${id}-url`} label={t('specs.controls.proof.url')} fault={faultOf('url')}>
          <input id={`${id}-url`} type="url" inputMode="url" autoComplete="off" className={FIELD} value={form.url} disabled={busy} onChange={(event) => change({ url: event.target.value })} {...describedBy(`${id}-url`, { fault: faultOf('url') })} data-proof-field="url" />
        </Labelled>
      )}
      {form.kind === 'file' && (
        <Labelled id={`${id}-file`} label={t('specs.controls.proof.kind.file')} hint={t('specs.controls.proof.fileHint')} fault={faultOf('file')}>
          <input ref={file} id={`${id}-file`} type="file" accept={FILE_ACCEPT} className={`${FIELD} file:me-3`} disabled={busy} onChange={(event) => change({ file: event.target.files?.[0] ?? null })} {...describedBy(`${id}-file`, { hint: 'file', fault: faultOf('file') })} data-proof-field="file" />
        </Labelled>
      )}
      {form.kind === 'document' && <DocumentField id={`${id}-document`} client={client} params={params} chosen={form.document} busy={busy} fault={faultOf('document')} onChoose={(document) => change({ document })} />}
      <div className="flex min-w-0 flex-wrap gap-3">
        <Labelled id={`${id}-title`} label={t('specs.controls.proof.title')} hint={titleHint} fault={faultOf('title')} className="flex-1 basis-56">
          <input id={`${id}-title`} dir="auto" autoComplete="off" className={FIELD} value={form.title} disabled={busy} placeholder={form.kind === 'link' ? undefined : proofTitle({ ...form, title: '' })} onChange={(event) => change({ title: event.target.value })} {...describedBy(`${id}-title`, { hint: titleHint, fault: faultOf('title') })} data-proof-field="title" />
        </Labelled>
        <Labelled id={`${id}-goodUntil`} label={t('specs.controls.file.columns.goodUntil')} fault={faultOf('goodUntil')}>
          <input id={`${id}-goodUntil`} type="date" className={SELECT} min={today} max={lastDay(today)} value={form.goodUntil} disabled={busy} onChange={(event) => change({ goodUntil: event.target.value })} {...describedBy(`${id}-goodUntil`, { fault: faultOf('goodUntil') })} data-proof-field="goodUntil" />
        </Labelled>
      </div>
      <SpecsProblemNotice problem={problem} />
      <div className="flex flex-wrap gap-2">
        <PrimaryButton type="button" disabled={busy} aria-busy={busy} onClick={add} data-proof-save="">{t(busy ? 'specs.demands.saving' : 'specs.controls.proof.add')}</PrimaryButton>
        <SecondaryButton disabled={busy} onClick={onClose} data-proof-cancel="">{t('specs.project.cancel')}</SecondaryButton>
      </div>
    </div>
  )
}

/** A document of the project, by its words. */
function DocumentField({ id, client, params, chosen, busy, fault, onChoose }: { id: string; client: DemandsClient; params: ControlParams; chosen: ProofForm['document']; busy: boolean; fault: string | null; onChoose(document: ProofForm['document']): void }) {
  const { t } = useTranslation()
  const [query, setQuery] = useState('')
  const load = useMemo(() => (chosen === null ? (q: string) => documentChoices(client, params, q) : null), [client, params, chosen])
  const { state, retry } = useChoices(load, query)
  if (chosen) {
    return (
      <p className="flex min-w-0 flex-wrap items-center gap-2 text-label-sm" data-proof-document={chosen.id}>
        <span className="min-w-0 wrap-anywhere" dir="auto">{chosen.title}</span>
        <SecondaryButton className="h-7 px-2 text-label-sm" disabled={busy} onClick={() => onChoose(null)}>{t('specs.controls.proof.otherDocument')}</SecondaryButton>
      </p>
    )
  }
  return (
    <div id={id} tabIndex={-1} className="outline-none">
      <ChoiceList
        name="proof-document"
        searchLabel={t('specs.controls.proof.findDocument')}
        listLabel={t('specs.controls.proof.documents')}
        query={query}
        state={state}
        empty={t(query.trim() ? 'specs.sources.add.nothing' : 'specs.controls.proof.typeDocument')}
        fault={fault}
        onQuery={setQuery}
        onChoose={(documentId) => {
          const found = state.items.find((i) => i.id === documentId)
          if (found) onChoose({ id: documentId, title: documentName(found) })
        }}
        onRetry={retry}
      />
    </div>
  )
}
