/**
 * The second half of a signature (SGN-11). Whoever chose its meaning signed in again and is back on the page, whose address
 * has `sign=<id>`: the dialog reads what they are about to sign, shows what will be printed, and **Sign** signs it. When the
 * sign-in does not count (none yet, an old one that the identity provider let pass, five minutes ago) it says why and offers a
 * new one. Closing it cancels the signature, and the address loses `sign`.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { SigningRequest, SigningResult } from '@nexgile/platform-client'
import { SPEC_DOC_FILE_NAMES } from '@nexgile/spec-model/types'
import { formatDateTime } from '../../format'
import { Notice, PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { serverNow } from '../../server-clock'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import { reasonOf } from '../../shell/errors'
import { navigateShell, useShellSearch } from '../../shell/router'
import { approvalProblem, type ApprovalProblem } from '../approvals/model'
import { SkeletonRows, SpecsProblemNotice } from '../components/parts'
import { useDocumentNames } from '../hooks/useDocumentNames'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { isState, leaveToSignIn, signerWords, signingIdOf, STATE_KEYS, withoutSigning } from './model'

export interface SignReturnProps {
  client: SpecsClient
  orgId: string
  onSigned(result: SigningResult): void
}

/** The dialog while the page's address asks for a signature. */
export function SignReturn({ client, orgId, onSigned }: SignReturnProps) {
  const id = signingIdOf(useShellSearch())
  if (!id) return null
  const close = () => navigateShell(withoutSigning(window.location), { replace: true })
  return (
    <SignDialog
      key={id}
      client={client}
      orgId={orgId}
      id={id}
      onClose={close}
      onSigned={(result) => {
        close()
        onSigned(result)
      }}
    />
  )
}

type Loaded = { status: 'loading' } | { status: 'ready'; request: SigningRequest } | { status: 'error'; problem: ApprovalProblem }

export function SignDialog({ client, orgId, id, onClose, onSigned }: SignReturnProps & { id: string; onClose(): void }) {
  const { t } = useTranslation()
  const documentName = useDocumentNames()
  const [loaded, setLoaded] = useState<Loaded>({ status: 'loading' })
  const [busy, setBusy] = useState<'sign' | 'leave' | 'cancel' | null>(null)
  const [problem, setProblem] = useState<ApprovalProblem | null>(null)
  const open = useRef(true)
  const running = useRef(false)
  const params = { orgId, signingId: id }

  const read = useCallback(async () => {
    try {
      const request = await client.call('specs.signing.get', { params: { orgId, signingId: id } })
      if (open.current) setLoaded({ status: 'ready', request })
    } catch (error) {
      const next = approvalProblem(error)
      // somebody else's, or gone: the person may have signed in with another account
      if (open.current) setLoaded({ status: 'error', problem: next.gone ? { key: 'specs.signatures.sign.notYours' } : next })
    }
  }, [client, orgId, id])
  useEffect(() => {
    open.current = true
    void read()
    return () => {
      open.current = false
    }
  }, [read])

  const request = loaded.status === 'ready' ? loaded.request : null
  // when the time to sign is over the dialog asks for another sign-in
  const signBy = request?.signBy ?? null
  useEffect(() => {
    if (!signBy) return
    const timer = setTimeout(() => void read(), Math.max(0, Date.parse(signBy) - serverNow()) + 500)
    return () => clearTimeout(timer)
  }, [signBy, read])

  async function sign() {
    if (running.current) return
    running.current = true
    setBusy('sign')
    setProblem(null)
    try {
      const result = await client.call('specs.signing.sign', { params })
      if (open.current) onSigned(result)
    } catch (error) {
      if (!open.current) return
      if (isState(reasonOf(error))) await read()
      else setProblem(approvalProblem(error))
    } finally {
      running.current = false
      if (open.current) setBusy(null)
    }
  }

  function leave() {
    if (!request || busy) return
    setBusy('leave')
    leaveToSignIn(request, () => {
      setBusy(null)
      void read()
    })
  }

  async function cancel() {
    if (busy) return
    if (request && request.state !== 'signed' && request.state !== 'ended') {
      setBusy('cancel')
      // it ends by itself in minutes when this does not reach the server
      await client.call('specs.signing.cancel', { params }).catch(() => undefined)
      if (!open.current) return
    }
    onClose()
  }

  // a request that failed on its way can be sent again: one that arrived after all answers that it is signed
  const may = request?.state === 'ready' && (!problem || problem.retryable === true)
  const again = request?.state === 'sign_in' || request?.state === 'old_sign_in'
  return (
    <SettingsDialog
      name="sign-approval"
      title={request ? t('specs.signatures.sign.title', { file: documentName(request.phase) }) : t('specs.signatures.sign.titleAny')}
      busy={busy !== null}
      wide
      onClose={() => void cancel()}
      onSubmit={() => {
        if (may) void sign()
        else if (again) leave()
      }}
      actions={
        <>
          <SecondaryButton onClick={() => void cancel()} disabled={busy !== null} data-sign-cancel="">{t(may || again ? 'specs.approvals.cancel' : 'common.close')}</SecondaryButton>
          {may && <PrimaryButton type="submit" disabled={busy !== null} aria-disabled={busy !== null} data-sign-confirm="">{t(busy === 'sign' ? 'specs.signatures.sign.signing' : 'specs.signatures.sign.action')}</PrimaryButton>}
          {again && <PrimaryButton type="submit" disabled={busy !== null} aria-disabled={busy !== null} data-sign-again="">{t(busy === 'leave' ? 'specs.signatures.approve.leaving' : 'specs.signatures.approve.action')}</PrimaryButton>}
        </>
      }
    >
      {loaded.status === 'loading' && <SkeletonRows rows={4} label={t('specs.signatures.sign.loading')} />}
      {loaded.status === 'error' && <SpecsProblemNotice problem={loaded.problem} {...(loaded.problem.retryable ? { onRetry: () => void read() } : {})} />}
      {request && <SigningFacts request={request} />}
      <SpecsProblemNotice problem={problem} />
      {problem && !problem.retryable && <p className="text-label-sm" data-sign-start-again="">{t('specs.signatures.sign.startAgain')}</p>}
    </SettingsDialog>
  )
}

/** What will be printed, or why it cannot be signed now (unit tests render it with `react-dom/server`). */
export function SigningFacts({ request }: { request: SigningRequest }) {
  const { t, i18n } = useTranslation()
  if (request.state !== 'ready') {
    return (
      <div data-sign-state={request.state}>
        <Notice tone="info">{t(STATE_KEYS[request.state])}</Notice>
      </div>
    )
  }
  const facts = [
    { key: 'name', label: t('specs.signatures.file.name'), value: request.printedName ? signerWords({ ...request, printedName: request.printedName }, t) : '' },
    { key: 'meaning', label: t('specs.signatures.file.meaning'), value: request.meaning },
    { key: 'text', label: t('specs.signatures.file.signed'), value: t('specs.signatures.sign.text', { file: SPEC_DOC_FILE_NAMES[request.phase], revision: request.revision }) },
    { key: 'time', label: t('specs.signatures.file.when'), value: t('specs.signatures.sign.when', { zone: request.timeZone }) },
    ...(request.note ? [{ key: 'note', label: t('specs.signatures.file.note'), value: request.note }] : []),
  ]
  return (
    <div className="flex min-w-0 flex-col gap-3 text-label-sm" data-sign-state="ready">
      <p>{t('specs.signatures.sign.about')}</p>
      <dl className="flex min-w-0 flex-col gap-1.5">
        {facts.map((fact) => (
          <div key={fact.key} className="flex min-w-0 flex-wrap gap-x-2">
            <dt className="text-foreground/70">{fact.label}</dt>
            <dd className="min-w-0 whitespace-pre-wrap font-medium wrap-anywhere" dir="auto" data-sign-fact={fact.key}>{fact.value}</dd>
          </div>
        ))}
      </dl>
      <p className="text-foreground/70" data-sign-by={request.signBy ?? ''}>{t('specs.signatures.sign.until', { time: formatDateTime(request.signBy ?? request.expiresAt, { locale: i18n.language || 'en' }) })}</p>
    </div>
  )
}
