/** Connects a chat program, or gives one that is connected a new login (DOR-4). What it asks comes from the platform with each kind of program; a login never comes back. */
import { useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { ChatProgram, ChatProgramList } from '@nexgile/platform-client'
import { GUIDES, guidePath, type GuideId } from '../../guides/guides'
import { PrimaryButton, SecondaryButton, TextField } from '../../pages/page-parts'
import { Choice } from '../../settings/components/form-fields'
import { ProblemNotice } from '../../settings/components/ProblemNotice'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import { platform } from '../../shell/platform'
import { useStep } from '../use-step'
import { chatProblem, programName } from './model'

type Kind = ChatProgramList['kinds'][number]

export function ConnectDialog({ orgId, kinds, again, onClose, onConnected }: { orgId: string; kinds: readonly Kind[]; again: ChatProgram | null; onClose(): void; onConnected(program: ChatProgram): void }) {
  const { t } = useTranslation()
  const id = useId()
  const [picked, setPicked] = useState(kinds[0]!.kind)
  const kind = kinds.find((one) => one.kind === picked) ?? kinds[0]!
  const [fields, setFields] = useState<Record<string, string>>({})
  const [isChecked, setChecked] = useState(false)
  const form = useRef<HTMLDivElement>(null)
  const { busy, error, run, clear } = useStep()
  const missing = kind.fields.filter(({ name }) => !fields[name]?.trim()).map(({ name }) => name)
  const guide = GUIDES.find((one): one is GuideId => one === kind.guide)
  const submit = () => {
    setChecked(true)
    if (missing.length > 0) {
      form.current?.querySelector<HTMLInputElement>(`[data-chat-field="${CSS.escape(missing[0]!)}"]`)?.focus()
      return
    }
    run(async () => onConnected((await platform.call('chatPrograms.connect', { params: { orgId }, body: { kind: kind.kind, fields: Object.fromEntries(kind.fields.map(({ name }) => [name, fields[name]!.trim()])) } })).item))
  }
  return (
    <SettingsDialog
      name="chat-connect" wide scrollBody title={again ? t('web.chatPrograms.connect.againTitle', { name: programName(again) }) : t('web.chatPrograms.connect.title')}
      description={<p>{t(again ? 'web.chatPrograms.connect.againText' : 'web.chatPrograms.connect.text')}</p>} busy={busy} onClose={onClose} onSubmit={submit}
      actions={
        <>
          <SecondaryButton disabled={busy} onClick={onClose}>{t('cloud.common.cancel')}</SecondaryButton>
          <PrimaryButton type="submit" disabled={busy} data-chat-connect-now="">{t(busy ? 'web.chatPrograms.connect.busy' : 'web.chatPrograms.connect.do')}</PrimaryButton>
        </>
      }
    >
      <div ref={form} className="flex min-w-0 flex-col gap-4">
        {kinds.length > 1 && <Choice legend={t('web.chatPrograms.connect.which')} name="kind" value={kind.kind} options={kinds.map((one) => ({ value: one.kind, label: one.title }))} busy={busy} onPick={(next) => { setPicked(next); setFields({}); setChecked(false); clear() }} />}
        {guide && <p className="text-label-sm"><a href={guidePath(guide)} target="_blank" rel="noopener" className="font-medium text-accent underline underline-offset-4">{t('web.chatPrograms.connect.guide', { title: kind.title })}</a></p>}
        {kind.fields.map(({ name, label, hint, isSecret }) => (
          <TextField
            key={`${kind.kind}:${name}`} id={`${id}-${name}`} label={label} hint={hint ?? undefined} error={isChecked && missing.includes(name) ? t('web.chatPrograms.connect.missing') : null} value={fields[name] ?? ''} disabled={busy}
            type={isSecret ? 'password' : 'text'} autoComplete="off" spellCheck={false} autoCapitalize="none" maxLength={8_000} enterKeyHint="go" className="w-full font-mono" data-chat-field={name}
            onChange={(event) => { clear(); setFields((last) => ({ ...last, [name]: event.target.value })) }}
          />
        ))}
        {kind.fields.some(({ isSecret }) => isSecret) && <p className="text-label-sm text-secondary">{t('web.chatPrograms.connect.kept')}</p>}
        {error !== null && <div data-chat-refused=""><ProblemNotice problem={chatProblem(error, kind.title)} /></div>}
      </div>
    </SettingsDialog>
  )
}
