/**
 * BIG-3, **Send to somebody**: another person of the project reads pages of an answer and takes them over. With one page only the person is
 * asked for; with many, which of them go: those with a flag at first, for they are what needs somebody who knows.
 */
import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { PageToTake } from '@nexgile/platform-client'
import { useMoreLines } from '@nexgile/ui/page-search'
import { formatNumber } from '../../format'
import { DangerButton, PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import { useLoaded } from '../../settings/components/use-loaded'
import { AddSomebody } from '../components/AddSomebody'
import { SkeletonRows, SpecsProblemNotice } from '../components/parts'
import { SPECS_LINK_ACTION } from '../components/specs-styles'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { PEOPLE_SELECT } from '../rule-checks/people-parts'
import type { SpecsProblem } from '../specs-errors'
import { isWithAnother, pageKey, sendProblem } from './model'

const NOBODY = 'nobody'
/** Pages that are drawn at once. */
const ROWS = 100

export interface SendPagesDialogProps {
  client: SpecsClient
  orgId: string
  projectId: string
  /** Those that may be sent; one: it is the one that is read. */
  pages: readonly PageToTake[]
  /** They are of a long run, which everybody in the project may read, and not of a chat of the person's own. */
  ofRun?: boolean
  /** Where somebody is added to the project, for whoever may do that. */
  addHref?: string | null
  onSend(to: string | null, pages: readonly PageToTake[]): Promise<void>
  onClose(): void
}

export function SendPagesDialog({ client, orgId, projectId, pages, ofRun = false, addHref, onSend, onClose }: SendPagesDialogProps) {
  const { t } = useTranslation()
  const people = useLoaded(projectId, () => client.call('specs.sentPages.people', { params: { orgId, projectId } }))
  const flagged = pages.filter((p) => p.flags > 0 && !isWithAnother(p))
  const [chosen, setChosen] = useState<ReadonlySet<string>>(() => new Set((flagged.length > 0 ? flagged : pages).map(pageKey)))
  const [to, setTo] = useState('')
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<SpecsProblem | null>(null)
  const going = pages.filter((p) => chosen.has(pageKey(p)))
  const n = (count: number) => ({ count, n: formatNumber(count) })
  const isBack = to === NOBODY
  const mayGo = !busy && to !== '' && going.length > 0

  async function submit() {
    if (!mayGo) return
    setBusy(true)
    setProblem(null)
    try {
      await onSend(isBack ? null : to, isBack ? going.filter(isWithAnother) : going)
      onClose()
    } catch (error) {
      setProblem(sendProblem(error))
      setBusy(false)
    }
  }

  const list = people.state.status === 'ready' ? people.state.data.items : []
  // taken back is what somebody else has; without one of those there is nothing to take back
  const mayTakeBack = going.some(isWithAnother)
  const isNobodyThere = people.state.status === 'ready' && list.length === 0 && !mayTakeBack
  const Submit = isBack ? DangerButton : PrimaryButton
  return (
    <SettingsDialog
      name="send-pages"
      wide
      scrollBody
      title={pages.length === 1 ? t('specs.takeOver.send.titleOne', { title: pages[0]!.title }) : t('specs.takeOver.send.title')}
      description={<p className="wrap-anywhere">{t(ofRun ? 'specs.takeOver.send.introRun' : 'specs.takeOver.send.intro')}</p>}
      busy={busy}
      onClose={onClose}
      onSubmit={() => void submit()}
      actions={
        <>
          <SecondaryButton onClick={onClose} disabled={busy}>{t('cloud.common.cancel')}</SecondaryButton>
          <Submit type="submit" disabled={!mayGo} aria-disabled={!mayGo} data-send-pages={going.length}>
            {busy ? t('specs.takeOver.send.busy') : isBack ? t('specs.takeOver.send.takeBack') : going.length === 0 ? t('specs.takeOver.send.submitNone') : t('specs.takeOver.send.submit', n(going.length))}
          </Submit>
        </>
      }
    >
      {people.state.status === 'loading' && <SkeletonRows rows={1} label={t('specs.takeOver.send.loading')} />}
      {people.state.status === 'error' && <SpecsProblemNotice problem={sendProblem(people.state.error)} onRetry={people.reload} />}
      {isNobodyThere && <p className="text-label-sm wrap-anywhere" data-send-nobody="">{t('specs.takeOver.send.nobodyThere')}<AddSomebody href={addHref} /></p>}
      {people.state.status === 'ready' && !isNobodyThere && (
        <label className="flex min-w-0 flex-col gap-1.5">
          <span className="text-label-sm font-medium">{t('specs.takeOver.send.to')}</span>
          <select value={to} disabled={busy} onChange={(event) => setTo(event.target.value)} className={PEOPLE_SELECT} data-send-to="">
            <option value="" disabled>{t('specs.takeOver.send.choose')}</option>
            {list.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            {mayTakeBack && <option value={NOBODY}>{t('specs.takeOver.send.nobody')}</option>}
          </select>
        </label>
      )}
      {pages.length > 1 && !isNobodyThere && <Which {...{ pages, flagged, chosen, busy }} onChange={(next) => {
        setChosen(next)
        if (isBack && !pages.some((p) => next.has(pageKey(p)) && isWithAnother(p))) setTo('')
      }} />}
      <SpecsProblemNotice problem={problem} />
    </SettingsDialog>
  )
}

/** Which of them go. */
function Which({ pages, flagged, chosen, busy, onChange }: { pages: readonly PageToTake[]; flagged: readonly PageToTake[]; chosen: ReadonlySet<string>; busy: boolean; onChange(next: ReadonlySet<string>): void }) {
  const { t } = useTranslation()
  const id = useId()
  const [rows, setRows] = useMoreLines(ROWS)
  const n = (count: number) => ({ count, n: formatNumber(count) })
  const pick = (some: readonly PageToTake[], words: string, name: string) => (
    <button type="button" className={`${SPECS_LINK_ACTION} text-accent pointer-coarse:min-h-11`} disabled={busy} onClick={() => onChange(new Set(some.map(pageKey)))} data-send-pick={name}>{words}</button>
  )
  return (
    <fieldset className="flex min-w-0 flex-col gap-1.5" aria-describedby={id}>
      <legend className="mb-1.5 text-label-sm font-medium">{t('specs.takeOver.send.which')}</legend>
      <div className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-1 text-label-sm">
        {flagged.length > 0 && pick(flagged, t('specs.takeOver.send.pickFlagged', n(flagged.length)), 'flagged')}
        {pick(pages, t('specs.takeOver.send.pickAll', n(pages.length)), 'all')}
        {pick([], t('specs.takeOver.send.pickNone'), 'none')}
      </div>
      <ul className="flex max-h-72 min-w-0 flex-col divide-y divide-border overflow-y-auto rounded-md border border-border" data-send-which={pages.length}>
        {pages.slice(0, rows).map((page) => {
          const key = pageKey(page)
          return (
            <li key={key}>
              <label className="flex min-w-0 cursor-pointer items-start gap-2.5 px-3 py-2 text-label-sm pointer-coarse:min-h-11">
                <input
                  type="checkbox" checked={chosen.has(key)} disabled={busy} className="mt-0.5 size-4 shrink-0 accent-[var(--accent)]" data-send-page={key}
                  onChange={(event) => {
                    const next = new Set(chosen)
                    if (event.target.checked) next.add(key)
                    else next.delete(key)
                    onChange(next)
                  }}
                />
                <span className="min-w-0 flex-1 wrap-anywhere">
                  <span dir="auto">{page.title}</span>
                  {page.flags > 0 && <span className="text-foreground/70"> · {t('specs.takeOver.flags', n(page.flags))}</span>}
                  {isWithAnother(page) && <span className="block text-foreground/70">{t('specs.takeOver.send.isWith', { name: page.sent!.to.name })}</span>}
                </span>
              </label>
            </li>
          )
        })}
        {pages.length > rows && (
          <li className="px-3 py-2"><button type="button" className={`${SPECS_LINK_ACTION} text-label-sm text-accent`} onClick={() => setRows(rows + ROWS)}>{t('specs.takeOver.more', n(Math.min(ROWS, pages.length - rows)))}</button></li>
        )}
      </ul>
      <p id={id} role="status" className="text-label-sm text-foreground/70" data-send-chosen={chosen.size}>{t('specs.takeOver.send.chosen', { ...n(chosen.size), of: formatNumber(pages.length) })}</p>
    </fieldset>
  )
}
