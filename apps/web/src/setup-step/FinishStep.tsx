/**
 * "I'm done", for the colleague a step was handed to (docs/cloud/setup.md): whoever asked is told, with a note if there is
 * something to say, and the step closes to them. They end on a page that says so, because this one is theirs no more.
 */
import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { SETUP_HANDOVER_NOTE_MAX, type MySetupHandover } from '@nexgile/platform-client'
import { NoteField } from '../pages/NoteField'
import { SecondaryButton } from '../pages/page-parts'
import { ConfirmDialog } from '../settings/components/ConfirmDialog'
import { settingsProblem } from '../settings/settings-errors'
import { shortName } from '../shell/display'
import { platform } from '../shell/platform'
import { navigateShell } from '../shell/router'
import { rememberFinished } from './finished'
import { setupHandovers } from './handovers'
import { SETUP_STEP_PATH } from './steps'

export function FinishStep({ handover }: { handover: MySetupHandover }) {
  const { t } = useTranslation()
  const [asks, setAsks] = useState(false)
  const [note, setNote] = useState('')
  const id = useId()
  const { askedBy } = handover

  async function finish() {
    try {
      await platform.call('setupHandovers.finish', { params: { handoverId: handover.id }, body: { note: note.trim() || null } })
    } catch (error) {
      // taken back, or finished in another tab: it is closed all the same
      if (!settingsProblem(error).gone) throw error
    }
    rememberFinished(handover)
    navigateShell(SETUP_STEP_PATH, { replace: true })
    void setupHandovers.refresh()
  }

  return (
    <>
      <SecondaryButton onClick={() => setAsks(true)} data-step-done="">{t('web.setupStep.finish.action')}</SecondaryButton>
      {asks && (
        <ConfirmDialog
          name="finish-step"
          title={t('web.setupStep.finish.title')}
          description={t(askedBy ? 'web.setupStep.finish.named' : 'web.setupStep.finish.anonymous', { name: shortName(askedBy ?? '', 80) })}
          confirmLabel={t('web.setupStep.finish.confirm')}
          busyLabel={t('web.setupStep.finish.busy')}
          onClose={() => setAsks(false)}
          onConfirm={finish}
        >
          <NoteField id={`${id}-note`} label={t('web.setupStep.finish.note')} example={t('web.setupStep.finish.noteHint')} maxLength={SETUP_HANDOVER_NOTE_MAX} value={note} onChange={setNote} />
        </ConfirmDialog>
      )}
    </>
  )
}
