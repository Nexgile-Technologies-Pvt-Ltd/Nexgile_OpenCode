/** A conversation of a simulated user as a test of the package (QUA-4): what went wrong once is tried again with every version. */
import { startOf } from '@nexgile/agent-spec/cut'
import { useId, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { writeFile, type PackageModel } from '@nexgile/agent-spec/files'
import { filePath, PACKAGE_LIMITS as L } from '@nexgile/agent-spec/schema'
import { type TalkReport, testOfTalk } from '@nexgile/agent-spec/simulate'
import { STUDIO_PROJECT_LIMITS } from '@nexgile/platform-client'
import { Notice, PrimaryButton, SecondaryButton, TextField } from '../../pages/page-parts'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import type { StudioClient } from '../home-store'
import { useOnce } from '../once'
import { useStep } from '../release/parts'
import { idFrom } from '../try/as-test'
import { Refused } from './parts'
import { roundProblem } from './words'

interface KeepTestProps {
  client: StudioClient
  params: { orgId: string; projectId: string }
  model: PackageModel
  version: number
  talk: TalkReport
  onClose(): void
  onMade(path: string): Promise<void>
}

export function KeepTest({ client, params, model, version, talk, onClose, onMade }: KeepTestProps) {
  const { t } = useTranslation()
  const id = useId()
  const [title, setTitle] = useState(() => startOf(t('studio.rounds.keep.first', { user: talk.user.title, wish: talk.wish.title }), L.title))
  const isWithout = title.trim() === ''
  const made = useMemo(() => {
    const named = title.trim() || talk.wish.title
    const name = idFrom(named, (one) => Object.hasOwn(model.tests, one), 'conversation')
    const test = testOfTalk(model, talk, { id: name, title: named })
    return test && { path: filePath('tests', name), file: writeFile('tests', name, test) }
  }, [model, talk, title])
  const once = useOnce()
  const { busy, error, run } = useStep(undefined, roundProblem)
  const save = () => {
    if (isWithout || !made?.file.ok) return
    const { path, file: { text } } = made as { path: string; file: { text: string } }
    void run('save', async () => {
      const body = { base: version, message: t('studio.try.test.message', { title: title.trim() }).slice(0, STUDIO_PROJECT_LIMITS.message), files: [{ path, content: text }], deleted: [] }
      await once(body, (idempotencyKey) => client.call('studio.versions.save', { params, body }, { idempotencyKey }))
      await onMade(path)
    })
  }
  return (
    <SettingsDialog
      name="keep-talk" wide="lg" scrollBody busy={busy !== null} title={t('studio.rounds.keep.title')} onClose={onClose} onSubmit={save}
      description={<p>{t(talk.result === 'good' ? 'studio.rounds.keep.aboutGood' : 'studio.rounds.keep.about')}</p>}
      actions={
        <>
          <SecondaryButton onClick={onClose} disabled={busy !== null}>{t('cloud.common.cancel')}</SecondaryButton>
          <PrimaryButton type="submit" disabled={busy !== null || !made?.file.ok} data-save-test="">{t(busy ? 'studio.try.test.saving' : 'studio.try.test.save')}</PrimaryButton>
        </>
      }
    >
      <TextField id={`${id}-title`} label={t('studio.try.test.name')} dir="auto" maxLength={L.title} value={title} disabled={busy !== null} onChange={(event) => setTitle(event.target.value)} error={isWithout ? t('studio.try.test.nameMissing') : null} data-test-title="" />
      <p className="text-label-sm">{t('studio.rounds.keep.personal')}</p>
      {made?.file.ok && (
        <div className="flex min-w-0 flex-col gap-1">
          <p id={`${id}-file`} className="text-label-sm font-medium wrap-anywhere" data-test-path={made.path}>{made.path}</p>
          <pre dir="ltr" tabIndex={0} role="group" aria-labelledby={`${id}-file`} className="max-h-72 min-w-0 overflow-auto rounded-md border border-border bg-sunken p-2 font-mono text-[0.75rem] leading-5 outline-none focus-visible:ring-2 focus-visible:ring-accent">{made.file.text}</pre>
        </div>
      )}
      {made && !made.file.ok && <Notice><span dir="auto" className="wrap-anywhere">{t('studio.try.test.impossible', { why: made.file.problems[0]!.message })}</span></Notice>}
      <Refused error={error} />
    </SettingsDialog>
  )
}
