/**
 * The signatures of a document, below its text (SGN-11): who signed, when and what the signature means, as every file prints
 * it, those of withdrawn approvals and of earlier texts too. **Check** compares the text that is stored for the signature with
 * the sum that was signed, and says whether they fit. Nothing is shown for a document that nobody signed.
 */
import { useCallback, useEffect, useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { SIGNATURE_LIMITS, type DocumentSignature, type DocumentSignatures as Signatures, type SignatureCheck } from '@nexgile/platform-client'
import { formatDateTime } from '../../format'
import { SecondaryButton } from '../../pages/page-parts'
import { SpecsProblemNotice } from '../components/parts'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { specsProblem, type SpecsProblem } from '../specs-errors'
import { checkLines, printedMoment, signerWords, WAY_KEYS } from './model'

export function DocumentSignatures({ client, orgId, documentId, refreshKey }: { client: SpecsClient; orgId: string; documentId: string; /** Another value: something changed, read them again. */ refreshKey?: string | number }) {
  const { t } = useTranslation()
  const [list, setList] = useState<Signatures | null>(null)
  const [problem, setProblem] = useState<SpecsProblem | null>(null)
  const round = useRef(0)
  const read = useCallback(async () => {
    const mine = ++round.current
    try {
      const next = await client.call('specs.signatures.list', { params: { orgId, documentId } })
      if (mine !== round.current) return
      setList(next)
      setProblem(null)
    } catch (error) {
      if (mine === round.current) setProblem(specsProblem(error))
    }
  }, [client, orgId, documentId])
  useEffect(() => {
    void read()
    return () => {
      round.current += 1
    }
  }, [read, refreshKey])

  // what was read stays while a later read fails; without anything the page says that it does not know
  if (!list) return problem && !problem.gone ? <SpecsProblemNotice problem={{ ...problem, key: 'specs.signatures.list.failed', values: {} }} onRetry={() => void read()} /> : null
  if (list.items.length === 0) return null
  return <SignatureList list={list} check={(signatureId) => client.call('specs.signatures.check', { params: { orgId, documentId, signatureId } })} title={t('specs.signatures.file.title')} />
}

export function SignatureList({ list, title, check }: { list: Signatures; title: string; check(signatureId: string): Promise<SignatureCheck> }) {
  const { t } = useTranslation()
  const id = useId()
  return (
    <section aria-labelledby={id} className="mt-4 flex min-w-0 flex-col gap-2 rounded-lg border border-border p-4" data-signatures={list.items.length}>
      <h2 id={id} className="text-label-lg font-semibold">{title}</h2>
      <p className="text-label-sm text-foreground/70">{t('specs.signatures.list.about')}</p>
      <ul className="flex min-w-0 flex-col divide-y divide-border">
        {list.items.map((s) => <SignatureItem key={s.id} signature={s} check={() => check(s.id)} />)}
      </ul>
      {list.more && <p className="text-label-sm text-foreground/70">{t('specs.signatures.list.more', { count: SIGNATURE_LIMITS.listed })}</p>}
    </section>
  )
}

function SignatureItem({ signature: s, check }: { signature: DocumentSignature; check(): Promise<SignatureCheck> }) {
  const { t, i18n } = useTranslation()
  const [found, setFound] = useState<SignatureCheck | null>(null)
  const [problem, setProblem] = useState<SpecsProblem | null>(null)
  const [busy, setBusy] = useState(false)
  const running = useRef(false)
  const name = signerWords(s, t)

  async function run() {
    if (running.current) return
    running.current = true
    setBusy(true)
    setProblem(null)
    setFound(null)
    try {
      setFound(await check())
    } catch (error) {
      setProblem(specsProblem(error))
    } finally {
      running.current = false
      setBusy(false)
    }
  }

  return (
    <li className="flex min-w-0 flex-col gap-1.5 py-3 text-label-sm" data-signature={s.id}>
      <div className="flex min-w-0 flex-wrap items-start justify-between gap-2">
        <div className="flex min-w-0 flex-1 basis-48 flex-col gap-0.5">
          <p className="wrap-anywhere"><span className="font-medium" dir="auto" data-signature-name="">{name}</span>, <span dir="auto" data-signature-meaning="">{s.meaning}</span></p>
          <p><time dateTime={s.signedAt} data-signature-time="">{printedMoment(s)}</time></p>
          <p className="text-foreground/70">{t(WAY_KEYS[s.method])}</p>
        </div>
        <SecondaryButton className="h-8 px-2.5 text-label-sm" aria-disabled={busy} aria-label={t('specs.signatures.check.label', { name })} onClick={() => void run()} data-signature-check="">
          {t(busy ? 'specs.signatures.check.busy' : 'specs.signatures.check.action')}
        </SecondaryButton>
      </div>
      <p className="text-foreground/70 wrap-anywhere">
        {t('specs.signatures.file.text', { revision: s.revision, sha256: s.sha256 })}
        {!s.sameText && <> <span data-signature-changed="">{t(s.phase === 'tasks' ? 'specs.signatures.file.changedPlan' : 'specs.signatures.file.changed')}</span></>}
      </p>
      {s.withdrawnAt && <p data-signature-withdrawn="">{t('specs.signatures.file.withdrawn', { date: formatDateTime(s.withdrawnAt, { locale: i18n.language || 'en' }) })}</p>}
      <div role="status" className="empty:hidden">{found && <CheckResult check={found} />}</div>
      <SpecsProblemNotice problem={problem} />
    </li>
  )
}

/** The sentences of a check (unit tests render it with `react-dom/server`). */
export function CheckResult({ check }: { check: SignatureCheck }) {
  const { t } = useTranslation()
  return (
    <div className={`flex min-w-0 flex-col gap-1 rounded-md border px-3 py-2 ${check.fits ? 'border-success/40 bg-success/5' : 'border-destructive/40 bg-destructive/5'}`} data-signature-fits={check.fits}>
      <p className="font-medium">{t(check.fits ? 'specs.signatures.check.yes' : 'specs.signatures.check.no')}</p>
      {checkLines(check).map((line) => <p key={line.key} className="wrap-anywhere">{t(line.key, line.values)}</p>)}
    </div>
  )
}
