/**
 * The same files signed once more (CNX-2, docs/agents/studio-releases.md#sign-the-same-files-again). The tests of a published release have run
 * again since it was signed, such as with another model. Its page says so, and whoever may edit asks for a new signature with that report.
 */
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { StudioRelease, StudioReleaseAgain } from '@nexgile/platform-client'
import { formatDateTime, formatList } from '../../format'
import { Notice, PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import { ShellLink } from '../../shell/ShellLink'
import { LINK } from '../changes/parts'
import type { TakeFocus } from '../meanwhile'
import { useOnce } from '../once'
import { useUnsentText } from '../unsent'
import type { ReleasesProps } from './Overview'
import { Part, Refused, useStep, WordsField } from './parts'
import { nameOf } from './words'

export type OnAsked = (release: StudioRelease, focus: TakeFocus) => void
type AgainProps = Pick<ReleasesProps, 'client' | 'params' | 'hrefOf' | 'onMove'> & { release: StudioRelease; again: StudioReleaseAgain; onAsked: OnAsked; onChanged(): void }

/** What this signature will be good for. The second person reads it first. */
function AskAgainDialog({ client, params, release, again: { report }, onAsked, onChanged, onClose }: Omit<AgainProps, 'hrefOf' | 'onMove'> & { onClose(): void }) {
  const { t } = useTranslation()
  const [words, setWords] = useUnsentText(`release.again.${release.id}`)
  const [isTouched, setTouched] = useState(false)
  const { busy, error, run } = useStep(onChanged)
  const once = useOnce()
  const submit = () => {
    setTouched(true)
    if (words.trim() === '') return
    void run('again', async ({ focus }) => {
      const body = { words, report: report.id }
      const asked = await once(body, (idempotencyKey) => client.call('studio.releases.signAgain', { params: { ...params, releaseId: release.id }, body }, { idempotencyKey }))
      setWords('')
      onAsked(asked, focus)
    })
  }
  return (
    <SettingsDialog
      name="sign-again" title={t('studio.releases.again.dialog', { name: nameOf(release) })} description={<p>{t('studio.releases.again.dialogAbout')}</p>} busy={busy !== null} onClose={onClose} onSubmit={submit}
      actions={<><SecondaryButton onClick={onClose} disabled={busy !== null}>{t('cloud.common.cancel')}</SecondaryButton><PrimaryButton type="submit" disabled={busy !== null}>{t(busy ? 'studio.releases.ask.busy' : 'studio.releases.again.ask')}</PrimaryButton></>}
    >
      <WordsField name="again" label={t('studio.releases.again.why')} hint={t('studio.releases.again.whyHint')} value={words} onChange={setWords} isMissing={isTouched && words.trim() === ''} disabled={busy !== null} />
      <Refused error={error} />
    </SettingsDialog>
  )
}

export function Again({ hrefOf, onMove, ...props }: AgainProps) {
  const { t } = useTranslation()
  const [isAsking, setAsking] = useState(false)
  const { report, open, mayAsk } = props.again
  const at = { time: formatDateTime(report.testedAt), models: formatList([...new Set(report.models.map(({ name }) => name))]) }
  return (
    <Part title={t('studio.releases.again.title')} name="again">
      <p dir="auto" className="wrap-anywhere" data-again={report.result}>
        {t(report.result === 'failed' ? 'studio.releases.again.failed' : report.models.length === 0 ? 'studio.releases.again.passedWithout' : 'studio.releases.again.passed', at)}
        {report.result === 'passed_with_exception' && ` ${t('studio.releases.again.exception')}`}
      </p>
      {report.result !== 'failed' && <p>{t('studio.releases.again.about')}</p>}
      {open !== null
        ? <p>{t('studio.releases.again.open')} <ShellLink href={hrefOf({ release: open })} onClick={onMove} className={LINK} data-open-again={open}>{t('studio.releases.again.openLink')}</ShellLink></p>
        : report.result === 'failed' ? null
        : mayAsk ? <PrimaryButton onClick={() => setAsking(true)} className="w-fit" data-sign-again="">{t('studio.releases.again.press')}</PrimaryButton>
        : <p className="text-secondary" data-may-not-sign-again="">{t('studio.releases.ask.notForRole')}</p>}
      {isAsking && <AskAgainDialog {...props} onClose={() => { setAsking(false); props.onChanged() }} />}
    </Part>
  )
}

/** Which of two signatures of the same files this one is. */
export function OtherSignature({ release: { againOf, replacedBy, state }, hrefOf, onMove }: Pick<ReleasesProps, 'hrefOf' | 'onMove'> & { release: StudioRelease }) {
  const { t } = useTranslation()
  const link = (id: string, words: string, name: string) => <ShellLink href={hrefOf({ release: id })} onClick={onMove} className="underline underline-offset-2" data-other-signature={name}>{words}</ShellLink>
  const isOver = state === 'refused' || state === 'withdrawn' || state === 'taken_back'
  return (
    <>
      {state === 'replaced' && <Notice>{t('studio.releases.again.replaced')} {replacedBy !== undefined && link(replacedBy, t('studio.releases.again.replacedLink'), 'later')}</Notice>}
      {againOf !== undefined && state !== 'replaced' && !isOver && <Notice tone="info">{t(state === 'published' ? 'studio.releases.again.signed' : 'studio.releases.again.waits')} {link(againOf, t('studio.releases.again.beforeLink'), 'earlier')}</Notice>}
    </>
  )
}
