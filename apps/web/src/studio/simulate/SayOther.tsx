/** A person says how a conversation went, in place of the judge (QUA-4). Their reason stays beside it. */
import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { STUDIO_ROUND_LIMITS as L, type StudioRoundLine, type StudioRoundTalk } from '@nexgile/platform-client'
import { PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import type { StudioClient } from '../home-store'
import { FIELD, Labelled, saidOf, Segments } from '../judges/parts'
import { useStep } from '../release/parts'
import { Refused } from './parts'
import { roundProblem } from './words'

interface SayOtherProps {
  client: StudioClient
  params: { orgId: string; projectId: string; roundId: string; place: number }
  line: StudioRoundLine
  onClose(): void
  onSaid(talk: StudioRoundTalk): void
}

export function SayOther({ client, params, line, onClose, onSaid }: SayOtherProps) {
  const { t } = useTranslation()
  const id = useId()
  const isOpen = line.result === 'unknown'
  const [verdict, setVerdict] = useState<'good' | 'not_good'>(line.result === 'not_good' ? 'good' : 'not_good')
  const [note, setNote] = useState('')
  const [isTouched, setTouched] = useState(false)
  const { busy, error, run } = useStep(undefined, roundProblem)
  const problem = isTouched && note.trim() === '' ? t('studio.rounds.say.missing') : undefined
  const save = () => {
    setTouched(true)
    if (note.trim() === '') return
    void run('say', async () => onSaid(await client.call('studio.rounds.judge', { params, body: { verdict, note: note.trim(), seen: null } })))
  }
  return (
    <SettingsDialog
      name="say-otherwise" wide busy={busy !== null} title={t(isOpen ? 'studio.rounds.say.press' : verdict === 'good' ? 'studio.rounds.say.pressGood' : 'studio.rounds.say.pressWrong')} description={<p>{t('studio.rounds.say.about')}</p>} onClose={onClose} onSubmit={save}
      actions={
        <>
          <SecondaryButton onClick={onClose} disabled={busy !== null}>{t('cloud.common.cancel')}</SecondaryButton>
          <PrimaryButton type="submit" disabled={busy !== null} data-save-verdict="">{t('studio.rounds.say.save')}</PrimaryButton>
        </>
      }
    >
      {isOpen && <Segments<'good' | 'not_good'> label={t('studio.rounds.say.how')} name="verdict" value={verdict} onChange={setVerdict} options={[['good', t('studio.rounds.short.good')], ['not_good', t('studio.rounds.short.wrong')]]} />}
      <Labelled id={`${id}-note`} label={t('studio.rounds.say.why')} hint={t('studio.rounds.say.whyHint')} problem={problem}>
        <textarea {...saidOf(`${id}-note`, 'x', problem)} rows={3} dir="auto" maxLength={L.note} value={note} disabled={busy !== null} onChange={(event) => setNote(event.target.value)} className={`${FIELD} w-full py-1.5`} data-verdict-note="" />
      </Labelled>
      <Refused error={error} />
    </SettingsDialog>
  )
}
