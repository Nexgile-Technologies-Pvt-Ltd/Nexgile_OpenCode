/** KNW-6: the questions before something about the reader's arriving meetings changes: another reader of a choice, its end, and the end of a sign-in. */
import { useId, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { ArrivingMeetingPlace, MeetingChoice, MeetingsDisconnected } from '@nexgile/platform-client'
import { unlessGone } from '../../specs-errors'
import { DangerButton, PrimaryButton, SecondaryButton } from '../../../pages/page-parts'
import { Choice } from '../../../settings/components/form-fields'
import { SettingsDialog } from '../../../settings/components/SettingsDialog'
import { SpecsProblemNotice } from '../../components/parts'
import type { SpecsProblem } from '../../specs-errors'
import { ForWhom, KnowsBox } from './ChooseMeetingsDialog'
import { arrivalsProblem, choiceName } from './model'
import type { ArrivalsClient } from './use-arrivals'

/** A question whose yes is sent once, however often it is pressed; a refusal stands in it. */
function Question({ name, title, description, yes, busyLabel, danger = false, canSay = true, children, onYes, onClose }: {
  name: string
  title: string
  description?: ReactNode
  yes: string
  busyLabel: string
  danger?: boolean
  canSay?: boolean
  children?(busy: boolean): ReactNode
  onYes(): Promise<void>
  onClose(): void
}) {
  const { t } = useTranslation()
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<SpecsProblem | null>(null)
  const running = useRef(false)
  async function say() {
    if (running.current || !canSay) return
    running.current = true
    setBusy(true)
    setProblem(null)
    try {
      await onYes()
      onClose()
    } catch (error) {
      setProblem(arrivalsProblem(error))
      setBusy(false)
    } finally {
      running.current = false
    }
  }
  const Yes = danger ? DangerButton : PrimaryButton
  return (
    <SettingsDialog
      name={name}
      wide
      scrollBody={false}
      busy={busy}
      title={title}
      description={description}
      onClose={onClose}
      onSubmit={() => void say()}
      actions={
        <>
          <SecondaryButton onClick={onClose} disabled={busy}>{t('specs.knowledge.cancel')}</SecondaryButton>
          <Yes type="submit" disabled={busy || !canSay} aria-disabled={busy || !canSay} data-arrivals-yes="">{busy ? busyLabel : yes}</Yes>
        </>
      }
    >
      <div className="flex min-w-0 flex-col gap-4 text-label-sm">
        {children?.(busy)}
        <SpecsProblemNotice problem={problem} />
      </div>
    </SettingsDialog>
  )
}

interface OfChoice {
  choice: MeetingChoice
  orgId: string
  projectId: string
  client: ArrivalsClient
  onDone(): Promise<void> | void
  onClose(): void
}

const useChoiceName = (choice: Pick<MeetingChoice, 'kind' | 'name'>): string => {
  const { t } = useTranslation()
  const name = choiceName(choice)
  return typeof name === 'string' ? name : t(name.key, name.values)
}

export function StopChoiceDialog({ choice, orgId, projectId, client, onDone, onClose }: OfChoice) {
  const { t } = useTranslation()
  return (
    <Question
      name="stop-meetings"
      title={t('specs.knowledge.arrivals.stop.title', { name: useChoiceName(choice) })}
      description={<p>{t('specs.knowledge.arrivals.stop.help')}</p>}
      yes={t('specs.knowledge.arrivals.stop.yes')}
      busyLabel={t('specs.knowledge.arrivals.stop.busy')}
      danger
      onYes={async () => {
        await unlessGone(client.call('specs.arrivals.stop', { params: { orgId, projectId, choiceId: choice.id } }))
        await onDone()
      }}
      onClose={onClose}
    />
  )
}

/** From the next meeting on: who gets the files, and whether people from outside know. */
export function ChangeChoiceDialog({ choice, orgId, projectId, client, mayAdd, onDone, onClose }: OfChoice & { mayAdd: boolean }) {
  const { t } = useTranslation()
  const id = useId()
  const [isPrivate, setIsPrivate] = useState(choice.isPrivate || !mayAdd)
  const [outsideKnow, setOutsideKnow] = useState(choice.outsideKnowAt !== null)
  const asksEach = choice.kind === 'ask'
  const changed = { ...(isPrivate === choice.isPrivate ? {} : { isPrivate }), ...(asksEach || outsideKnow === (choice.outsideKnowAt !== null) ? {} : { outsideKnow }) }
  return (
    <Question
      name="change-meetings"
      title={useChoiceName(choice)}
      description={<p>{t('specs.knowledge.arrivals.change.help')}</p>}
      yes={t('specs.knowledge.arrivals.change.yes')}
      busyLabel={t('specs.knowledge.arrivals.change.busy')}
      onYes={async () => {
        if (Object.keys(changed).length === 0) return
        await client.call('specs.arrivals.change', { params: { orgId, projectId, choiceId: choice.id }, body: changed })
        await onDone()
      }}
      onClose={onClose}
    >
      {(busy) => (
        <>
          <ForWhom isPrivate={isPrivate} mayAdd={mayAdd} busy={busy} onPick={setIsPrivate} />
          {!asksEach && <KnowsBox id={`${id}-outside`} checked={outsideKnow} busy={busy} label={t('specs.knowledge.arrivals.choose.outside')} hint={t('specs.knowledge.arrivals.choose.outsideHint')} onChange={setOutsideKnow} data-arrivals-outside="" />}
        </>
      )}
    </Question>
  )
}

type Files = 'keep' | 'delete'

/** The end of the reader's sign-in at a place. With files here they say what becomes of them; nothing is picked beforehand. */
export function DisconnectMeetingsDialog({ place, orgId, client, onDone, onClose }: { place: Pick<ArrivingMeetingPlace, 'id' | 'name' | 'choices' | 'files'>; orgId: string; client: ArrivalsClient; onDone(files: MeetingsDisconnected): Promise<void> | void; onClose(): void }) {
  const { t } = useTranslation()
  const [files, setFiles] = useState<Files | null>(place.files === 0 ? 'keep' : null)
  return (
    <Question
      name="disconnect-meetings"
      title={t('specs.knowledge.arrivals.disconnect.title', { place: place.name })}
      description={<p>{t(place.choices > 0 ? 'specs.knowledge.arrivals.disconnect.help' : 'specs.knowledge.arrivals.disconnect.helpNothing')}</p>}
      yes={t(files === 'delete' ? 'specs.knowledge.arrivals.disconnect.yesDelete' : 'specs.knowledge.arrivals.disconnect.yes')}
      busyLabel={t('specs.knowledge.arrivals.disconnect.busy')}
      danger
      canSay={files !== null}
      onYes={async () => {
        const went = await unlessGone(client.call('specs.arrivals.disconnect', { params: { orgId, connectionId: place.id }, query: { files: files ?? 'keep' } }))
        // ended in another window already: what became of the files was said there
        await onDone(went ?? { deleted: 0, kept: 0 })
      }}
      onClose={onClose}
    >
      {(busy) => place.files > 0 && (
        <Choice
          legend={t('specs.knowledge.arrivals.disconnect.files', { count: place.files })}
          name="files"
          value={files}
          busy={busy}
          onPick={(value: Files) => setFiles(value)}
          options={[
            { value: 'keep', label: t('specs.knowledge.arrivals.disconnect.keep'), hint: t('specs.knowledge.arrivals.disconnect.keepHint') },
            { value: 'delete', label: t('specs.knowledge.arrivals.disconnect.delete'), hint: t('specs.knowledge.arrivals.disconnect.deleteHint') },
          ]}
        />
      )}
    </Question>
  )
}
