/** A chat, or an address of the organisation's own, that hears of findings (EVA-8): where it is, of which projects, and of what. Its address is a secret and is never shown again. */
import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { STUDIO_ALL_FINDINGS_LIMITS as L, STUDIO_CHAT_NEWS, STUDIO_FINDING_CHATS, type StudioChatNews, type StudioFindingChat, type StudioFindingChatKind } from '@nexgile/platform-client'
import { browserTimeZone, zoneName } from '../../../format'
import { PrimaryButton, SecondaryButton } from '../../../pages/page-parts'
import { SettingsDialog } from '../../../settings/components/SettingsDialog'
import { FieldMissing } from '../../changes/parts'
import type { StudioClient } from '../../home-store'
import { findingsProblem, Refused } from '../problems'
import { FIELD, Labelled, saidOf, Segments } from '../../judges/parts'
import { useOnce } from '../../once'
import { useStep } from '../../release/parts'
import { useUnitsAnswer } from '../../units/Belongs'
import { inARow, treeOf, wayWords } from '../../units/unit-words'
import { CHAT_KINDS, hourWords, NEWS_WORDS } from './words'

export function HourSelect({ id, label, value, disabled, onChange }: { id: string; label: string; value: number; disabled: boolean; onChange(hour: number): void }) {
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <label htmlFor={id} className="text-label-sm font-medium">{label}</label>
      <select id={id} value={value} disabled={disabled} onChange={({ target }) => onChange(Number(target.value))} className={`${FIELD} h-10 tabular-nums`} data-hour="">{Array.from({ length: 24 }, (_, hour) => <option key={hour} value={hour}>{hourWords(hour)}</option>)}</select>
    </div>
  )
}

/** Null: it is an address to which a message can be sent. */
export function addressProblem(address: string): string | null {
  const at = URL.canParse(address.trim()) ? new URL(address.trim()) : null
  return at?.protocol === 'https:' && at.username === '' && at.password === '' ? null : 'studio.findings.chat.wrongAddress'
}
const HINTS: Readonly<Record<StudioFindingChatKind, string>> = { teams: 'studio.findings.chat.teamsHint', slack: 'studio.findings.chat.slackHint', webhook: 'studio.findings.chat.webhookHint' }

interface ChatDialogProps {
  client: StudioClient
  orgId: string
  /** Null: a new one. */
  chat: StudioFindingChat | null
  onClose(): void
  /** `secret`: of an address of one's own, shown this once. */
  onSaved(secret: string | null): void
}

export function ChatDialog({ client, orgId, chat, onClose, onSaved }: ChatDialogProps) {
  const { t } = useTranslation()
  const id = useId()
  const allUnits = useUnitsAnswer(client)
  const units = allUnits.value?.units ?? []
  const once = useOnce()
  const [kind, setKind] = useState<StudioFindingChatKind>(chat?.kind ?? 'teams')
  const [name, setName] = useState(chat?.name ?? '')
  const [address, setAddress] = useState('')
  const [unitId, setUnit] = useState<string | null>(chat?.unit?.id ?? null)
  const [tells, setTells] = useState<readonly StudioChatNews[]>(chat?.tells ?? ['critical', 'back'])
  const [atHour, setHour] = useState(chat?.atHour ?? 8)
  const [isOn, setOn] = useState(chat?.isOn ?? true)
  const [isTouched, setTouched] = useState(false)
  const { busy, error, run } = useStep(undefined, findingsProblem)
  const isBusy = busy !== null
  const timeZone = chat && chat.atHour === atHour ? chat.timeZone : (browserTimeZone() ?? 'UTC')
  const wrongName = isTouched && name.trim() === '' ? t('studio.findings.chat.nameMissing') : undefined
  // of one that is there, no address means the one of before
  const wrongAt = chat && address.trim() === '' ? null : addressProblem(address)
  const wrongAddress = isTouched && wrongAt ? t(wrongAt) : undefined
  const wrongTells = isTouched && tells.length === 0 ? t('studio.findings.chat.tellsMissing') : undefined
  const save = () => {
    setTouched(true)
    if (name.trim() === '' || wrongAt || tells.length === 0) return
    void run('chat', async () => {
      const set = { name: name.trim(), unitId, tells: STUDIO_CHAT_NEWS.filter((news) => tells.includes(news)), atHour, timeZone, isOn }
      if (chat) {
        const body = { ...set, ...(address.trim() !== '' && { address: address.trim() }) }
        await once(body, (idempotencyKey, version) => client.call('studio.findings.changeChat', { params: { orgId, chatId: chat.id }, body: { ...body, version } }, { idempotencyKey }), chat.version)
        onSaved(null)
      } else {
        const body = { kind, address: address.trim(), ...set }
        // without a key, because the answer holds a secret: the service knows the same chat again
        const { secret } = await client.call('studio.findings.addChat', { params: { orgId }, body })
        onSaved(secret)
      }
    })
  }
  return (
    <SettingsDialog
      name="findings-chat" wide="lg" scrollBody busy={isBusy} title={t(chat ? 'studio.findings.chat.changeTitle' : 'studio.findings.chat.add')} description={<p>{t('studio.findings.chat.dialogAbout')}</p>} onClose={onClose} onSubmit={save}
      actions={<><SecondaryButton onClick={onClose} disabled={isBusy}>{t('common.cancel')}</SecondaryButton><PrimaryButton type="submit" disabled={isBusy} data-chat-save="">{t(isBusy ? 'studio.findings.watch.saving' : 'common.save')}</PrimaryButton></>}
    >
      {!chat && (
        <div className="flex min-w-0 flex-col gap-1">
          <p className="text-label-sm font-medium">{t('studio.findings.chat.kind')}</p>
          <Segments label={t('studio.findings.chat.kind')} name="chat-kind" value={kind} disabled={isBusy} onChange={(one) => setKind(one)} options={STUDIO_FINDING_CHATS.map((one) => [one, t(CHAT_KINDS[one])] as const)} />
        </div>
      )}
      <Labelled id={`${id}-name`} label={t('studio.findings.chat.name')} problem={wrongName}>
        <input {...saidOf(`${id}-name`, null, wrongName)} type="text" dir="auto" autoComplete="off" maxLength={L.chatName} value={name} disabled={isBusy} onChange={({ target }) => setName(target.value)} className={`${FIELD} h-10 w-full`} data-chat-name="" />
      </Labelled>
      <Labelled id={`${id}-address`} label={t(chat ? 'studio.findings.chat.newAddress' : 'studio.findings.chat.address')} hint={`${chat ? t('studio.findings.chat.newAddressHint', { host: chat.host }) : t(HINTS[kind])} ${t('studio.findings.chat.addressNotKept')}`} problem={wrongAddress}>
        <input {...saidOf(`${id}-address`, 'x', wrongAddress)} type="url" dir="ltr" autoComplete="off" spellCheck={false} maxLength={L.address} value={address} disabled={isBusy} onChange={({ target }) => setAddress(target.value)} className={`${FIELD} h-10 w-full`} data-chat-address="" data-is-secret="" />
      </Labelled>
      <FieldMissing answer={allUnits} label={t('studio.findings.chat.unit')} />
      {allUnits.error === null && (units.length > 0 || unitId !== null) && (
        <Labelled id={`${id}-unit`} label={t('studio.findings.chat.unit')} hint={t('studio.findings.chat.unitHint')}>
          <select {...saidOf(`${id}-unit`, 'x', undefined)} value={unitId ?? ''} disabled={isBusy} onChange={({ target }) => setUnit(target.value || null)} className={`${FIELD} h-10 w-full truncate`} data-chat-unit="">
            <option value="">{t('studio.findings.chat.ofNoUnit')}</option>
            {inARow(treeOf(units)).map(({ unit }) => <option key={unit.id} value={unit.id}>{wayWords(units, unit.id)}</option>)}
          </select>
        </Labelled>
      )}
      <fieldset disabled={isBusy} aria-describedby={wrongTells ? `${id}-tells-problem` : undefined} className="flex min-w-0 flex-col gap-1.5">
        <legend className="pb-1 text-label-sm font-medium">{t('studio.findings.chat.tells')}</legend>
        {STUDIO_CHAT_NEWS.map((news) => (
          <label key={news} className="flex min-w-0 items-start gap-2 text-label-sm max-sm:min-h-8"><input type="checkbox" checked={tells.includes(news)} onChange={({ target }) => setTells(target.checked ? [...tells, news] : tells.filter((one) => one !== news))} className="mt-0.5 size-4 shrink-0 accent-[color:var(--accent-solid)]" data-chat-tells={news} /><span className="min-w-0 wrap-anywhere">{t(NEWS_WORDS[news].what)}</span></label>
        ))}
        {wrongTells && <p id={`${id}-tells-problem`} className="text-label-sm text-destructive">{wrongTells}</p>}
      </fieldset>
      {tells.includes('digest') && (
        <div className="flex min-w-0 flex-wrap items-end gap-3"><HourSelect id={`${id}-hour`} label={t('studio.findings.chat.digestAt')} value={atHour} disabled={isBusy} onChange={setHour} /><p className="pb-2.5 text-label-sm text-secondary">{t('studio.findings.told.zone', { zone: zoneName(timeZone) })}</p></div>
      )}
      {chat && <label className="flex min-w-0 items-center gap-2 text-label-sm max-sm:min-h-8"><input type="checkbox" checked={isOn} disabled={isBusy} onChange={({ target }) => setOn(target.checked)} className="size-4 shrink-0 accent-[color:var(--accent-solid)]" data-chat-is-on="" />{t('studio.findings.chat.on')}</label>}
      <Refused error={error} />
    </SettingsDialog>
  )
}
