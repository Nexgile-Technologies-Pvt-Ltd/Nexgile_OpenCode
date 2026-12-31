/**
 * RPO-7.3, review by area: **Create all of this area** shows once what the area proposed, in the order in which it is
 * created, and then creates what is ticked, one document after another, each from its proposal and as the person. What a
 * failed request left is created by pressing the button again.
 */
import { SPECS_LINK, SPECS_LIST } from '../components/specs-styles'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { createIdempotencyKey, type RecoveryArea, type RecoveryDocument } from '@nexgile/platform-client'
import { formatNumber } from '../../format'
import { PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import { ShellLink, SkeletonRows, SpecsProblemNotice } from '../components/parts'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { ProgressBar } from '../rule-checks/ProgressBar'
import type { SpecsProblem } from '../specs-errors'
import type { RunParams } from './dialogs'
import { chosenAfter, chosenFirst, createdHere, createDocuments, createProblem, documentKey, mayCreate, recoveryProblem, type CreateResult } from './model'
import { Boxed } from './parts'

export function CreateAreaDialog({ client, params, area, userId, seq, readHref = null, onClose, onChanged }: { client: SpecsClient; params: RunParams; area: Pick<RecoveryArea, 'id' | 'name'>; userId: string; /** BIG-2: where a document is read whole before it is created with its text; null while it arrives as suggestions. */ readHref?: ((page: { messageId: string; proposalId: string }) => string) | null; /** Counts what happened in the project. */ seq: number; onClose(): void; /** Something of the area was created. */ onChanged(): void }) {
  const { t } = useTranslation()
  const { orgId, projectId, runId } = params
  const [documents, setDocuments] = useState<readonly RecoveryDocument[] | null>(null)
  const [chosen, setChosen] = useState<ReadonlySet<string>>(new Set())
  const [problem, setProblem] = useState<SpecsProblem | null>(null)
  /** While documents are created: how many of how many. */
  const [progress, setProgress] = useState<{ done: number; of: number } | null>(null)
  const [result, setResult] = useState<CreateResult>({ created: [], refused: [], short: {} })
  /** What was asked for here: an answer that never came says nothing of a document that is there. */
  const [tried, setTried] = useState<ReadonlySet<string>>(new Set())
  const working = useRef(false)
  /** What somebody ticked or unticked here. */
  const touched = useRef(new Set<string>())
  /** What was read last, and with which question: answers can come in another order. */
  const shown = useRef<{ items: readonly RecoveryDocument[]; at: number } | null>(null)
  const asked = useRef(0)
  const open = useRef(true)
  useEffect(() => {
    open.current = true
    return () => {
      open.current = false
    }
  }, [])
  const [round, setRound] = useState(0)
  useEffect(() => {
    const at = ++asked.current
    const isNews = () => open.current && !working.current && at > (shown.current?.at ?? 0)
    client.call('specs.recovery.documents', { params: { orgId, projectId, runId, areaId: area.id } }).then(
      ({ items }) => {
        if (!isNews()) return
        const before = shown.current?.items
        shown.current = { items, at }
        setDocuments(items)
        setChosen((now) => (before ? chosenAfter(now, touched.current, before, items, userId) : new Set(chosenFirst(items, userId))))
        if (!before) setProblem(null)
      },
      // what is shown stays when it cannot be read again
      (error: unknown) => isNews() && shown.current === null && setProblem(recoveryProblem(error)),
    )
  }, [client, orgId, projectId, runId, area.id, userId, round, seq])

  const made = useMemo(() => new Set(result.created), [result])
  const refused = useMemo(() => new Set(result.refused), [result])
  const done = createdHere(documents ?? [], made, tried)
  const mayMake = (d: RecoveryDocument) => mayCreate(d, userId) && !made.has(documentKey(d)) && !refused.has(documentKey(d))
  const next = (documents ?? []).filter((d) => mayMake(d) && chosen.has(documentKey(d)))
  const busy = progress !== null

  async function create() {
    if (working.current || next.length === 0) return
    working.current = true
    const before = result
    setProblem(null)
    setProgress({ done: 0, of: next.length })
    setTried(new Set([...tried, ...next.map(documentKey)]))
    const add = (now: CreateResult): CreateResult => ({ created: [...before.created, ...now.created], refused: [...before.refused, ...now.refused], short: { ...before.short, ...now.short } })
    try {
      await createDocuments(next, {
        create: async (d) => (await client.call('specs.agentChats.apply', { params: { orgId, chatId: d.chatId!, messageId: d.messageId }, body: { proposalId: d.proposalId } }, { idempotencyKey: createIdempotencyKey() })).proposal.applied?.skipped ?? 0,
        going: () => open.current,
        onStep(now) {
          setResult(add(now))
          setProgress({ done: now.created.length + now.refused.length, of: next.length })
        },
      })
    } catch (error) {
      if (open.current) setProblem(createProblem(error))
    } finally {
      working.current = false
      // what was told meanwhile was not read: the list says what is there, also of the one whose answer did not come
      if (open.current) setRound((n) => n + 1)
      onChanged()
      if (open.current) setProgress(null)
    }
  }

  const count = (n: number) => ({ count: n, documents: formatNumber(n) })
  const finished = documents !== null && !busy && (done > 0 || refused.size > 0) && next.length === 0
  const others = (documents ?? []).some((d) => !d.created && !mayCreate(d, userId))
  return (
    <SettingsDialog
      name="recovery-create"
      title={t('specs.recovery.create.title', { name: area.name })}
      description={<p>{t(readHref ? 'specs.recovery.create.textWhole' : 'specs.recovery.create.text')}</p>}
      wide="lg"
      scrollBody
      busy={busy}
      onClose={onClose}
      onSubmit={() => void create()}
      actions={
        <>
          <SecondaryButton onClick={onClose} disabled={busy} data-recovery-create-close="">{t(finished ? 'specs.recovery.close' : 'specs.project.cancel')}</SecondaryButton>
          {documents && !finished && (
            <PrimaryButton type="submit" disabled={busy || next.length === 0} aria-disabled={busy || next.length === 0} data-recovery-create-confirm={next.length}>
              {busy ? t('specs.recovery.create.going') : t('specs.recovery.create.save', count(next.length))}
            </PrimaryButton>
          )}
        </>
      }
    >
      {!documents && !problem && <SkeletonRows rows={3} label={t('specs.recovery.create.reading')} />}
      {documents && (
        <ul className={SPECS_LIST} data-recovery-documents={documents.length}>
          {documents.map((d) => {
            const there = d.created || made.has(documentKey(d))
            const missing = result.short[documentKey(d)] ?? 0
            const label = (
              <span className="flex min-w-0 flex-col wrap-anywhere">
                <span className="font-medium">{d.title}</span>
                <span className="text-foreground/70">
                  {d.kind === 'system_design' ? t('specs.recovery.create.design') : d.kind === 'product' ? t('specs.recovery.create.product') : d.parent ? t('specs.recovery.create.under', { parent: documents.find((p) => p.name === d.parent)?.title ?? d.parent }) : t('specs.recovery.create.feature')}
                </span>
                {there && <span data-recovery-made="">{t('specs.recovery.create.there')}</span>}
                {missing > 0 && <span className="text-destructive" data-recovery-short={missing}>{t('specs.recovery.create.short', { count: missing, sections: formatNumber(missing) })}</span>}
                {!there && refused.has(documentKey(d)) && <span className="text-destructive" data-recovery-refused="">{t('specs.recovery.create.nameTaken')}</span>}
                {!there && !refused.has(documentKey(d)) && d.rulesOpen > 0 && <span data-recovery-rules-open={d.rulesOpen}>{t('specs.recovery.create.rulesOpen', { count: d.rulesOpen, rules: formatNumber(d.rulesOpen) })}</span>}
                {!there && d.sameAs && <span data-recovery-same="">{t('specs.recovery.create.sameAs', { title: d.sameAs })}</span>}
              </span>
            )
            return (
              <li key={documentKey(d)} className="flex min-w-0 items-start gap-3 px-3 py-2 text-label-sm" data-recovery-document={d.name}>
                {mayMake(d) ? (
                  <label className="flex min-w-0 flex-1 items-start gap-2">
                    <input
                      type="checkbox"
                      className="mt-0.5 size-4 shrink-0 accent-[var(--color-accent)]"
                      checked={chosen.has(documentKey(d))}
                      disabled={busy}
                      onChange={(event) => {
                        const on = event.target.checked
                        touched.current.add(documentKey(d))
                        setChosen((now) => {
                          const to = new Set(now)
                          if (on) to.add(documentKey(d))
                          else to.delete(documentKey(d))
                          return to
                        })
                      }}
                    />
                    {label}
                  </label>
                ) : (
                  <div className="min-w-0 flex-1 ps-6">{label}</div>
                )}
                {readHref && mayMake(d) && !busy && <ShellLink href={readHref(d)} className={`${SPECS_LINK} shrink-0 text-accent pointer-coarse:min-h-11`} aria-label={t('specs.takeOver.readOf', { title: d.title })} data-recovery-read={d.name}>{t('specs.takeOver.read')}</ShellLink>}
              </li>
            )
          })}
        </ul>
      )}
      {others && <p className="text-label-sm" data-recovery-not-yours="">{t('specs.recovery.create.notYours')}</p>}
      <div role="status" className="flex min-w-0 flex-col gap-2 empty:hidden">
        {progress && (
          <>
            <p className="text-label-sm" data-recovery-progress={`${progress.done}/${progress.of}`}>{t('specs.recovery.create.progress', { done: formatNumber(progress.done), of: formatNumber(progress.of) })}</p>
            <ProgressBar done={progress.done} of={progress.of} label={t('specs.recovery.create.progressLabel')} text={t('specs.recovery.create.progress', { done: formatNumber(progress.done), of: formatNumber(progress.of) })} />
          </>
        )}
        {finished && <Boxed data-recovery-created={done}>{[...(done > 0 ? [t('specs.recovery.create.done', count(done))] : []), ...(refused.size > 0 ? [t('specs.recovery.create.notDone', count(refused.size))] : [])].join(' ')}</Boxed>}
      </div>
      <SpecsProblemNotice problem={finished ? null : problem} {...(documents === null ? { onRetry: () => { setProblem(null); setRound((n) => n + 1) } } : {})} />
    </SettingsDialog>
  )
}
