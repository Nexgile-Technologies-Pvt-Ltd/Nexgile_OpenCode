/**
 * The version that is not signed yet (SAF-1): what is different in it, and the steps on its way. Whoever writes asks for the approval, a second person
 * says yes or no, and where the key stays with the company, somebody gives its signature.
 */
import { useCallback, useId, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { written } from '@nexgile/agent-spec/signs'
import { STUDIO_CONTENT_RULES_LIMITS as L, type StudioContentRulesAt, type StudioContentRulesChange, type StudioContentRulesPage, type StudioContentRulesVersion } from '@nexgile/platform-client'
import { formatDateTime, formatNumber } from '../../format'
import { DangerButton, Notice, PrimaryButton, SECONDARY_BUTTON_CLASS, SecondaryButton } from '../../pages/page-parts'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import { ToldValue, ToldValues } from '../../settings/components/ToldValues'
import { settingsPath } from '../../settings/registry'
import { reasonOf } from '../../shell/errors'
import { ShellLink } from '../../shell/ShellLink'
import { LINK, Problem, Reading } from '../changes/parts'
import { toFirstWrong } from '../first-wrong'
import type { StudioClient } from '../home-store'
import { studioContentRulesPath, studioRulesTryPath } from '../paths'
import { FIELD, LABEL, SUMMARY, useStep, WordsField } from '../release/parts'
import { COMMAND } from '../release/Sign'
import { saveAs } from '../save-as'
import { useKept } from '../tests/use-kept'
import { useUnsentText } from '../unsent'
import { Card, Refused, SMALL_BUTTON } from './parts'
import { DONE, sure } from './sure'
import { type ExampleRuns, useExampleRuns } from './use-examples'
import { differenceLines, nameOr, rulesProblem, summaryOf, titleOf } from './words'

export interface StepProps {
  client: StudioClient
  orgId: string
  orgSlug: string
  page: StudioContentRulesPage
  /** The page after a step, and what the person just did. */
  onDone(page: StudioContentRulesPage, words: string): void
  onRefused(): void
}

/** What is different, line by line. */
export function Differences({ at, isShort = false }: { at: StudioContentRulesAt; isShort?: boolean }) {
  const { t } = useTranslation()
  if (at.changes.length === 0) return <p className="text-label-sm" data-rules-same="">{t('studio.contentRules.difference.same', { number: at.since ?? 0 })}</p>
  return <DifferenceTable changes={at.changes} moreChanges={at.moreChanges} isShort={isShort} />
}

/** `isAll`: these are not changes but everything that holds, so there is no before. */
export function DifferenceTable({ changes, moreChanges = 0, isShort = false, isAll = false }: { changes: readonly StudioContentRulesChange[]; moreChanges?: number; isShort?: boolean; isAll?: boolean }) {
  const { t } = useTranslation()
  const lines = differenceLines(t, changes)
  return (
    <div className={`min-w-0 overflow-y-auto rounded-lg border border-border outline-none focus-visible:ring-2 focus-visible:ring-accent ${isShort ? 'max-h-72' : 'max-h-[55vh]'}`} role="region" aria-label={t(isAll ? 'studio.contentRules.sets.allTitle' : 'studio.contentRules.difference.title')} tabIndex={0}>
      <table className="w-full table-fixed border-collapse text-start text-label-sm" data-rules-differences={changes.length}>
        <thead className="sticky top-0 bg-raised">
          <tr className="text-secondary">{(['what', ...(isAll ? [] : ['before'] as const), 'after'] as const).map((column) => <th key={column} scope="col" className={`px-2.5 py-2 text-start font-normal ${column === 'what' ? 'w-[42%]' : ''}`}>{t(`studio.contentRules.difference.column.${column}`)}</th>)}</tr>
        </thead>
        <tbody>
          {lines.map(({ key, what, before, after }) => (
            <tr key={key} className="border-t border-border align-top">
              <th scope="row" dir="auto" className="min-w-0 px-2.5 py-2 text-start font-normal wrap-anywhere">{what}</th>
              {!isAll && <td className="min-w-0 px-2.5 py-2 text-secondary wrap-anywhere">{before}</td>}
              <td className="min-w-0 px-2.5 py-2 wrap-anywhere">{after}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {moreChanges > 0 && <p className="border-t border-border px-2.5 py-2 text-label-sm" data-rules-more-changes={moreChanges}>{t('studio.contentRules.difference.more', { count: moreChanges, number: formatNumber(moreChanges) })}</p>}
    </div>
  )
}

export function DifferenceDialog({ at, onClose }: { at: StudioContentRulesAt; onClose(): void }) {
  const { t } = useTranslation()
  const { number } = at.version
  return (
    <SettingsDialog
      name="rules-difference" wide="xl" title={at.since === null ? t('studio.contentRules.difference.first', { number }) : t('studio.contentRules.difference.between', { number, since: at.since })} onClose={onClose}
      actions={<SecondaryButton onClick={onClose}>{t('common.close')}</SecondaryButton>}
    >
      <Differences at={at} />
    </SettingsDialog>
  )
}

const Quote = ({ children }: { children: string }) => <blockquote dir="auto" className="border-s-2 border-border ps-3 text-label-sm whitespace-pre-line wrap-anywhere">{written(children)}</blockquote>
const Said = ({ children, name }: { children: ReactNode; name: string }) => <p dir="auto" className="text-label-sm wrap-anywhere" data-rules-said={name}>{children}</p>

/** How the examples are with this version. Whoever has to decide about it sees at once that one is not right any more. */
function ExamplesLine({ runs: { counts }, orgSlug }: { runs: ExampleRuns; orgSlug: string }) {
  const { t } = useTranslation()
  if (!counts || counts.of === 0) return null
  const values = { right: formatNumber(counts.right), of: formatNumber(counts.of) }
  return (
    <p className="text-label-sm" data-rules-examples-right={counts.right} data-of={counts.of}>
      {t(counts.right === counts.of ? 'studio.contentRules.draft.examplesRight' : 'studio.contentRules.draft.examplesNotRight', values)} <ShellLink href={studioRulesTryPath(orgSlug)} className={LINK}>{t('studio.contentRules.draft.examplesSee')}</ShellLink>
    </p>
  )
}

/** Somebody approved it although an example was not right: why, for everybody who asks later. */
export function DespiteLine({ version: { approved } }: { version: StudioContentRulesVersion }) {
  const { t } = useTranslation()
  const examples = approved?.examples
  if (!examples?.words) return null
  return <p dir="auto" className="text-label-sm wrap-anywhere" data-rules-despite="">{t('studio.contentRules.review.despiteThen', { right: formatNumber(examples.of - examples.broken - examples.notRun), of: formatNumber(examples.of), words: written(examples.words) })}</p>
}

export function DraftCard({ isSaving, ...props }: StepProps & { isSaving: boolean }) {
  const { t } = useTranslation()
  const { client, orgId, page, onDone, onRefused } = props
  const at = page.draft!
  const examples = useExampleRuns(client, orgId, isSaving ? null : 'draft', `${at.version.id} ${at.version.revision}`)
  const { id, revision, number, state, backTo, changed, asked, refused, approved } = at.version
  const [open, setOpen] = useState<'difference' | 'discard' | null>(null)
  const { busy, error, run } = useStep(onRefused, rulesProblem)
  const body = { id, revision }
  const withdraw = () => run('withdraw', async () => {
    onDone(await sure(client, orgId, () => client.call('studio.contentRules.withdraw', { params: { orgId }, body }), DONE.withdraw(id)), t('studio.contentRules.done.withdrawn', { number }))
  })
  const summary = summaryOf(t, at.changes, at.moreChanges)
  const isDraft = state === 'draft'
  return (
    <Card title={titleOf(t, at.version)} name="draft">
      <div className="contents" data-rules-draft={state} data-revision={revision}>
        <Said name="changed">{summary === '' ? t('studio.contentRules.draft.same', { name: nameOr(t, changed.by), number: at.since ?? 0 }) : t('studio.contentRules.draft.changed', { name: nameOr(t, changed.by), what: summary })}</Said>
        {backTo !== null && <Said name="back">{t('studio.contentRules.draft.back', { number: backTo })}</Said>}
        {refused && isDraft && <Notice tone="info"><div className="flex flex-col gap-1.5" data-rules-was-refused=""><p dir="auto" className="wrap-anywhere">{t('studio.contentRules.draft.refused', { name: nameOr(t, refused.by), time: formatDateTime(refused.at) })}</p><Quote>{refused.words}</Quote></div></Notice>}
        {asked && !isDraft && <><Said name="asked">{t('studio.contentRules.draft.asked', { name: nameOr(t, asked.by), time: formatDateTime(asked.at) })}</Said><Quote>{asked.words}</Quote></>}
        <ExamplesLine runs={examples} orgSlug={props.orgSlug} />
        {approved && state === 'approved' && <Said name="approved">{t('studio.contentRules.draft.approved', { name: nameOr(t, approved.by), time: formatDateTime(approved.at) })}</Said>}
        {state === 'approved' && <DespiteLine version={at.version} />}
        {state === 'asked' && <Differences at={at} isShort />}
        <div className="flex min-w-0 flex-wrap gap-2">
          {summary !== '' && <SecondaryButton onClick={() => setOpen('difference')} className={SMALL_BUTTON} data-rules-difference="">{t('studio.contentRules.draft.difference')}</SecondaryButton>}
          {page.mayWrite && isDraft && <SecondaryButton onClick={() => setOpen('discard')} disabled={isSaving} className={SMALL_BUTTON} data-rules-discard="">{t('studio.contentRules.draft.discard')}</SecondaryButton>}
          {page.mayWrite && !isDraft && <SecondaryButton onClick={() => void withdraw()} disabled={busy !== null} className={SMALL_BUTTON} data-rules-withdraw="">{t('studio.contentRules.draft.withdraw')}</SecondaryButton>}
        </div>
        <Refused error={error} />
        {isDraft && <Before {...props} />}
        {state === 'asked' && <Review key={`${id} ${revision}`} {...props} examples={examples} />}
        {state === 'approved' && (page.mayWrite ? <SignIt {...props} /> : <p className="text-label-sm text-secondary">{t('studio.contentRules.sign.others')}</p>)}
      </div>
      {open === 'difference' && <DifferenceDialog at={at} onClose={() => setOpen(null)} />}
      {open === 'discard' && <DiscardDialog {...props} onClose={() => setOpen(null)} />}
    </Card>
  )
}

/** What is missing, and for whoever may change that, the page where it is done. */
function Lacks({ what, orgSlug, mayWrite }: { what: 'approver' | 'key'; orgSlug: string; mayWrite: boolean }) {
  const { t } = useTranslation()
  const [href, press] = what === 'key' ? [studioContentRulesPath(orgSlug, { page: 'key' }), 'studio.contentRules.lacks.makeKey'] : [settingsPath(orgSlug, 'members'), 'studio.home.approval.let']
  return (
    <span data-rules-lacks={what}>
      {t(what === 'key' ? 'studio.contentRules.lacks.key' : 'studio.contentRules.lacks.approver')}
      {mayWrite && <> <ShellLink href={href} className={LINK} {...(what === 'key' && { 'data-rules-to-key': '' })}>{t(press)}</ShellLink></>}
    </span>
  )
}

/** What a draft still lacks before somebody can approve it. */
function Before({ page: { approvers, key, isPersonal, mayWrite, newest }, orgSlug }: StepProps) {
  const { t } = useTranslation()
  if (isPersonal) return <p className="text-label-sm text-secondary" data-rules-lacks="personal">{t('studio.contentRules.lacks.personal')}</p>
  return (
    <>
      <p className="text-label-sm text-secondary">{t('studio.contentRules.draft.second')}{newest && ` ${t('studio.contentRules.draft.onePress', { number: newest.version.number })}`}</p>
      {approvers === 0 && <Notice tone="info"><Lacks what="approver" orgSlug={orgSlug} mayWrite={mayWrite} /></Notice>}
      {key === null && <Notice tone="info"><Lacks what="key" orgSlug={orgSlug} mayWrite={mayWrite} /></Notice>}
    </>
  )
}

/** Why the version is as it is. The second person reads it, and later everybody who asks. */
export function AskDialog({ client, orgId, orgSlug, page, onDone, onRefused, onClose }: StepProps & { onClose(): void }) {
  const { t } = useTranslation()
  const { id, revision, number } = page.draft!.version
  /** Why the service would refuse it: the person can still write the sentence. */
  const lacks = page.approvers === 0 ? 'approver' : page.key === null ? 'key' : null
  const [words, setWords] = useUnsentText(`rules.ask.${id}`)
  const [isTouched, setTouched] = useState(false)
  const { busy, error, run } = useStep(onRefused, rulesProblem)
  return (
    <SettingsDialog
      name="rules-ask" title={t('studio.contentRules.ask.title', { number })} description={<p>{lacks ? <Lacks what={lacks} orgSlug={orgSlug} mayWrite={page.mayWrite} /> : t('studio.contentRules.ask.about', { count: page.approvers, number: formatNumber(page.approvers) })}</p>} wide="lg" busy={busy !== null} onClose={onClose}
      onSubmit={() => {
        setTouched(true)
        if (words.trim() === '') return
        void run('ask', async () => {
          const body = { id, revision, words }
          const next = await sure(client, orgId, () => client.call('studio.contentRules.ask', { params: { orgId }, body }), DONE.ask(id, words))
          setWords('')
          onClose()
          onDone(next, t('studio.contentRules.done.asked', { number }))
        })
      }}
      actions={<><SecondaryButton onClick={onClose} disabled={busy !== null}>{t('common.cancel')}</SecondaryButton><PrimaryButton type="submit" disabled={busy !== null || lacks !== null} data-rules-ask-now="">{t(busy ? 'studio.contentRules.ask.busy' : 'studio.contentRules.ask.press')}</PrimaryButton></>}
    >
      <Differences at={page.draft!} isShort />
      <WordsField name="rules-ask" label={t('studio.contentRules.ask.why')} hint={t('studio.contentRules.ask.whyHint')} value={words} onChange={setWords} maxLength={L.words} isMissing={isTouched && words.trim() === ''} disabled={busy !== null} />
      <Refused error={error} />
    </SettingsDialog>
  )
}

function DiscardDialog({ client, orgId, page, onDone, onRefused, onClose }: StepProps & { onClose(): void }) {
  const { t } = useTranslation()
  const { id, revision, number } = page.draft!.version
  const { busy, error, run } = useStep(onRefused, rulesProblem)
  return (
    <SettingsDialog
      name="rules-discard" title={t('studio.contentRules.discard.title', { number })} description={<p>{t('studio.contentRules.discard.about')}</p>} busy={busy !== null} onClose={onClose}
      actions={(
        <>
          <SecondaryButton onClick={onClose} disabled={busy !== null}>{t('common.cancel')}</SecondaryButton>
          <DangerButton
            disabled={busy !== null} data-rules-discard-now=""
            onClick={() => void run('discard', async () => {
              const next = await sure(client, orgId, () => client.call('studio.contentRules.discard', { params: { orgId }, body: { id, revision } }), DONE.discard(id))
              onClose()
              onDone(next, t('studio.contentRules.done.discarded', { number }))
            })}
          >{t(busy ? 'studio.contentRules.discard.busy' : 'studio.contentRules.discard.press')}</DangerButton>
        </>
      )}
    >
      <Refused error={error} />
    </SettingsDialog>
  )
}

const REVIEW_FORM = 'rules-review-form'
/** The button at the head of the page leads to the form: on a small screen, or below many Runtimes, nobody sees it at first. */
export const toReview = (): void => document.querySelector<HTMLElement>(`#${REVIEW_FORM} textarea`)?.focus()

/** The second person: a sentence, and yes or no. */
function Review({ client, orgId, page, onDone, onRefused, examples }: StepProps & { examples: ExampleRuns }) {
  const { t } = useTranslation()
  const { id, revision, number } = page.draft!.version
  // an approval can ask for a new sign-in, which leaves the page
  const [words, setWords] = useUnsentText(`rules.review.${id}.${revision}`)
  const [despite, setDespite] = useUnsentText(`rules.despite.${id}.${revision}`)
  /** For which of the two answers something was missing. */
  const [pressed, setPressed] = useState<'approve' | 'refuse' | null>(null)
  const isTouched = pressed !== null
  /** Studio said so at the approval: somebody changed an example meanwhile. */
  const [isNews, setNews] = useState(false)
  const { busy, error, run } = useStep(onRefused, rulesProblem)
  const form = useRef<HTMLFormElement>(null)
  const { mayNotReview } = page
  const { counts, again } = examples
  const needsReason = isNews || (counts !== null && counts.right < counts.of)
  if (mayNotReview !== null) return mayNotReview === 'not_open' ? null : <p className="text-label-sm text-secondary" data-rules-may-not={mayNotReview}>{t(`studio.contentRules.review.not.${mayNotReview}`)}</p>
  const decide = (step: 'approve' | 'refuse') => {
    setPressed(step)
    if (words.trim() === '' || (step === 'approve' && needsReason && despite.trim() === '')) return toFirstWrong(form.current)
    void run(step, async () => {
      const body = { id, revision, words }
      const send = step === 'refuse'
        ? () => client.call('studio.contentRules.refuse', { params: { orgId }, body })
        : () => client.call('studio.contentRules.approve', { params: { orgId }, body: { ...body, ...(needsReason && { despite }) } })
      const next = await sure(client, orgId, send, DONE[step](id, words)).catch((caught: unknown) => {
        if (reasonOf(caught) === 'examples_broken') {
          setNews(true)
          again()
        }
        throw caught
      })
      setWords('')
      setDespite('')
      onDone(next, t(step === 'refuse' ? 'studio.contentRules.done.refused' : next.draft ? 'studio.contentRules.done.approved' : 'studio.contentRules.done.signed', { number }))
    })
  }
  return (
    <form ref={form} noValidate onSubmit={(event) => event.preventDefault()} className="flex min-w-0 flex-col gap-3 border-t border-border pt-3" id={REVIEW_FORM} data-rules-review="">
      <WordsField name="rules-review" label={t('studio.contentRules.review.words')} hint={t('studio.contentRules.review.wordsHint')} value={words} onChange={setWords} maxLength={L.words} isMissing={isTouched && words.trim() === ''} disabled={busy !== null} />
      {needsReason && <WordsField name="rules-despite" label={t('studio.contentRules.review.despite')} hint={t('studio.contentRules.review.despiteHint')} value={despite} onChange={setDespite} maxLength={L.words} isMissing={pressed === 'approve' && despite.trim() === ''} disabled={busy !== null} />}
      <Refused error={error} />
      <div className="flex min-w-0 flex-wrap gap-3">
        <PrimaryButton onClick={() => decide('approve')} disabled={busy !== null} data-rules-approve="">{t(busy === 'approve' ? 'studio.releases.review.approving' : 'studio.contentRules.review.approve', { number })}</PrimaryButton>
        <DangerButton onClick={() => decide('refuse')} disabled={busy !== null} data-rules-refuse="">{t(busy === 'refuse' ? 'studio.releases.review.refusing' : 'studio.releases.review.refuse')}</DangerButton>
      </div>
      <p className="text-label-sm text-secondary">{t('studio.contentRules.review.then')}</p>
    </form>
  )
}

const bytesOf = (base64: string): Uint8Array<ArrayBuffer> => Uint8Array.from(atob(base64), (letter) => letter.charCodeAt(0))

/** The signature: a press when Studio keeps the key by now, or one that somebody made elsewhere. */
function SignIt({ client, orgId, orgSlug, page, onDone, onRefused }: StepProps) {
  const { t } = useTranslation()
  const field = useId()
  const { id, revision, number } = page.draft!.version
  const { key } = page
  // eslint-disable-next-line react-hooks/exhaustive-deps -- another version, or another key, has other bytes
  const read = useCallback((signal: AbortSignal) => client.call('studio.contentRules.statement', { params: { orgId } }, { signal }), [client, orgId, id, revision, key?.id])
  const { value, error, again } = useKept(key ? read : null)
  const [signature, setSignature] = useState('')
  const { busy, error: refused, run } = useStep(onRefused, rulesProblem)
  if (!key) return <Notice tone="info"><span data-rules-lacks="key">{t('studio.contentRules.lacks.key')} <ShellLink href={studioContentRulesPath(orgSlug, { page: 'key' })} className={LINK}>{t('studio.contentRules.lacks.makeKey')}</ShellLink></span></Notice>
  if (!value) return error === null ? <Reading text={t('studio.releases.sign.readingStatement')} /> : <Problem error={error} onRetry={again} />
  const isElsewhere = key.heldBy === 'customer'
  const given = signature.replace(/\s/g, '')
  return (
    <div className="flex min-w-0 flex-col gap-3 border-t border-border pt-3 text-label-sm" data-rules-sign={key.heldBy}>
      <p>{t('studio.contentRules.sign.about')}</p>
      {isElsewhere ? (
        <>
          <p dir="auto" className="wrap-anywhere">{t('studio.releases.sign.elsewhere', { key: key.name })}</p>
          <button type="button" onClick={() => saveAs(new Blob([bytesOf(value.toSign)], { type: 'application/octet-stream' }), 'to-sign.bin')} className={`${SECONDARY_BUTTON_CLASS} w-fit`} data-load-to-sign="">{t('studio.releases.sign.load')}</button>
          <ToldValues><ToldValue name="command" label={t('studio.releases.sign.command')} value={COMMAND} copy /></ToldValues>
          <details><summary className={SUMMARY}>{t('studio.releases.sign.statement')}</summary><pre tabIndex={0} className="mt-1 max-h-72 overflow-auto rounded-md border border-border bg-sunken px-3 py-2 font-mono whitespace-pre-wrap wrap-anywhere outline-none focus-visible:ring-2 focus-visible:ring-accent" data-statement="">{value.statement}</pre></details>
          <div className="flex min-w-0 flex-col gap-1">
            <label htmlFor={field} className={LABEL}>{t('studio.releases.sign.signature')}</label>
            <input id={field} dir="ltr" autoComplete="off" spellCheck={false} value={signature} onChange={(event) => setSignature(event.target.value)} disabled={busy !== null} className={`${FIELD} h-9 w-full font-mono`} data-signature="" />
          </div>
        </>
      ) : <p dir="auto" className="wrap-anywhere">{t('studio.releases.sign.with', { key: key.name })}</p>}
      <Refused error={refused} />
      <PrimaryButton
        className="w-fit" disabled={busy !== null || (isElsewhere && given === '')} data-rules-sign-now=""
        onClick={() => void run('sign', async () => {
          const body = { id: value.id, keyId: value.keyId, ...(isElsewhere && { signature: given }) }
          onDone(await sure(client, orgId, () => client.call('studio.contentRules.sign', { params: { orgId }, body }), DONE.sign(value.id)), t('studio.contentRules.done.signed', { number }))
        })}
      >{t(busy ? 'studio.releases.sign.busy' : 'studio.contentRules.sign.press', { number })}</PrimaryButton>
    </div>
  )
}
