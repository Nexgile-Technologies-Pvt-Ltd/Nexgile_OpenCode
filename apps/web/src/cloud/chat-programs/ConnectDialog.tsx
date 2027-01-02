/**
 * Connects a chat program, or gives one that is connected a new login (DOR-4). Which ways there are, what each asks and what the app may do there come from the platform
 * with each kind of program; a login never comes back. Slack (DOR-5): the app is made there of a file that the platform writes, and a page of Slack asks whether it may come in.
 * Microsoft Teams (DOR-6): the bot is made at Microsoft with the address from here, and the file of its app is there once the bot is connected (`AppFile.tsx`).
 */
import { KEY_FIELD } from '@nexgile/ui/key-field'
import { useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Download, ExternalLink } from 'lucide-react'
import type { ChatProgram, ChatProgramField, ChatProgramList, ChatProgramRight, PreparedChatProgram } from '@nexgile/platform-client'
import { builtIn } from '@nexgile/shared/i18n/built-in'
import { safeLinkUrl } from '../../account/git-account-links'
import { listFormat } from '../../format'
import { GUIDES, guidePath, type GuideId } from '../../guides/guides'
import { PrimaryButton, SecondaryButton, TextField } from '../../pages/page-parts'
import { saveBlobAs } from '../../settings/audit-export'
import { Choice } from '../../settings/components/form-fields'
import { LoadFailed } from '../../settings/components/LoadFailed'
import { ProblemNotice } from '../../settings/components/ProblemNotice'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import { SettingsLoading } from '../../settings/components/SettingsLoading'
import { ToldValue, ToldValues } from '../../settings/components/ToldValues'
import { useLoaded } from '../../settings/components/use-loaded'
import { reasonOf } from '../../shell/errors'
import { platform } from '../../shell/platform'
import { useStillHere } from '../../shell/use-still-here'
import { useStep } from '../use-step'
import { chatProblem, fieldProblems, programName, wayHint, wayLabel } from './model'

type Kind = ChatProgramList['kinds'][number]
export const OUTSIDE = 'font-medium text-accent underline underline-offset-4 wrap-anywhere'

/** The rights of the app by their names in the chat program, each with what needs it. `where`: only there it is missing. */
export function Rights({ rights, name }: { rights: ReadonlyArray<ChatProgramRight & { where?: readonly string[] }>; name: string }) {
  const { t } = useTranslation()
  return (
    <ul className="flex min-w-0 flex-col divide-y divide-border rounded-md border border-border bg-background text-label-sm" data-chat-rights={name}>
      {rights.map((right) => (
        <li key={right.name} className="flex min-w-0 flex-col gap-0.5 px-3 py-2">
          <code className="font-mono text-caption font-medium wrap-anywhere">{right.name}</code>
          <span className="text-secondary wrap-anywhere">{builtIn(right.why)}</span>
          {right.where && right.where.length > 0 && <span className="wrap-anywhere" data-chat-right-where="">{t('web.chatPrograms.missingIn', { where: listFormat('conjunction').format([...right.where]) })}</span>}
        </li>
      ))}
    </ul>
  )
}

/** A step with its number, for what is done in two places. */
function Step({ n, title, children }: { n: number; title: string; children: ReactNode }) {
  const id = useId()
  return (
    <section aria-labelledby={id} className="flex min-w-0 flex-col gap-3" data-chat-step={n}>
      <h3 id={id} className="flex min-w-0 items-center gap-2 text-label font-semibold">
        <span aria-hidden="true" className="grid size-6 shrink-0 place-items-center rounded-full bg-accent-tint text-caption text-accent">{n}</span>
        <span className="min-w-0 wrap-anywhere">{title}</span>
      </h3>
      {children}
    </section>
  )
}

/** What has several lines, such as a certificate. It cannot be a field for a password, so it is marked as one that nobody keeps. */
function LongField({ id, field: { name, label, hint, isSecret }, error, value, busy, onChange }: { id: string; field: ChatProgramField; error: string | null; value: string; busy: boolean; onChange(value: string): void }) {
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <label htmlFor={id} className="text-label-sm font-medium text-foreground">{builtIn(label)}</label>
      <textarea
        id={id} rows={5} value={value} disabled={busy} autoComplete="off" spellCheck={false} autoCapitalize="none" maxLength={MOST} data-chat-field={name} data-is-secret={isSecret ? '' : undefined} aria-invalid={error ? true : undefined}
        aria-describedby={[hint ? `${id}-hint` : '', error ? `${id}-error` : ''].filter(Boolean).join(' ') || undefined} onChange={(event) => onChange(event.target.value)}
        className={`w-full rounded-md border bg-background px-3 py-2 font-mono text-label-sm text-foreground outline-none focus-visible:ring-2 focus-visible:ring-accent ${error ? 'border-destructive' : 'border-[color:var(--border-control)]'}`}
      />
      {hint && <p id={`${id}-hint`} className="text-label-sm text-foreground/65 wrap-anywhere">{builtIn(hint)}</p>}
      {error && <p id={`${id}-error`} className="text-label-sm text-destructive wrap-anywhere">{error}</p>}
    </div>
  )
}

const focusField = (form: HTMLElement | null, name: string) => form?.querySelector<HTMLElement>(`[data-chat-field="${CSS.escape(name)}"]`)?.focus()
/** So long a field may be: the platform takes no more. */
const MOST = 8_000

export function ConnectDialog({ orgId, kinds, again, onClose, onConnected }: { orgId: string; kinds: readonly Kind[]; again: ChatProgram | null; onClose(): void; onConnected(program: ChatProgram): void }) {
  const { t } = useTranslation()
  const id = useId()
  const [picked, setPicked] = useState({ kind: kinds[0]!.kind, way: again?.way ?? '' })
  const kind = kinds.find((one) => one.kind === picked.kind) ?? kinds[0]!
  const way = kind.ways.find((one) => one.way === picked.way) ?? kind.ways[0]!
  const title = kind.title
  const { state, reload } = useLoaded(`chat-prepare:${orgId}:${kind.kind}:${way.way}:${again?.id ?? ''}`, () =>
    platform.call('chatPrograms.prepare', { params: { orgId }, body: { kind: kind.kind, way: way.way, ...(again && { programId: again.id }) } }))
  const prepared: PreparedChatProgram | null = state.status === 'ready' ? state.data : null
  const [fields, setFields] = useState<Record<string, string>>({})
  const [isChecked, setChecked] = useState(false)
  const form = useRef<HTMLDivElement>(null)
  const { busy, error, run, clear } = useStep()
  const stillHere = useStillHere()
  // what is there already stays as it was when its field is left empty
  const keeps = again !== null && again.way === way.way
  const missing = keeps ? [] : way.fields.filter(({ name }) => !fields[name]?.trim()).map(({ name }) => name)
  // what the platform says of a field stands under it
  const wrong = fieldProblems(error)
  const errorOf = (name: string): string | null => (isChecked && missing.includes(name) ? t('web.chatPrograms.connect.missing') : builtIn(wrong[name]) ?? null)
  const firstWrong = way.fields.find(({ name }) => wrong[name] !== undefined)?.name
  useEffect(() => {
    if (firstWrong !== undefined) focusField(form.current, firstWrong)
  }, [firstWrong])
  const guide = GUIDES.find((one): one is GuideId => one === kind.guide)
  const pick = (next: Partial<typeof picked>) => {
    setPicked({ ...picked, way: '', ...next })
    setFields({})
    setChecked(false)
    clear()
  }
  const submit = () => {
    setChecked(true)
    if (missing.length > 0) {
      focusField(form.current, missing[0]!)
      return
    }
    if (!prepared) return
    const isHere = stillHere()
    run(async () => {
      try {
        const given = Object.fromEntries(way.fields.map(({ name }) => [name, fields[name]?.trim() ?? '']).filter(([, value]) => value !== ''))
        const { item, open } = await platform.call('chatPrograms.connect', { params: { orgId }, body: { kind: kind.kind, way: way.way, programId: prepared.programId, fields: given } })
        if (item) return onConnected(item)
        const there = safeLinkUrl(open ?? '')
        if (!there) throw new Error('no address')
        if (!isHere()) return
        window.location.assign(there)
        // the browser is on its way out. Whoever comes back with Back can press again
        await new Promise((resolve) => window.addEventListener('pageshow', resolve, { once: true }))
      } catch (refused) {
        // the number belongs to another program now: the next press uses the new one
        if (reasonOf(refused) === 'changed_meanwhile') reload()
        throw refused
      }
    })
  }
  const file = prepared?.file
  const makes = safeLinkUrl(prepared?.link ?? '')
  const fieldsPart = (
    <>
      {keeps && <p className="text-label-sm text-secondary">{t('web.chatPrograms.connect.keeps')}</p>}
      {way.fields.map((field) => {
        const { name, label, hint, isSecret, isLong } = field
        const all = { id: `${id}-${name}`, error: errorOf(name), value: fields[name] ?? '' }
        const enter = (value: string) => { clear(); setFields((last) => ({ ...last, [name]: value })) }
        return isLong ? <LongField key={`${kind.kind}:${way.way}:${name}`} {...all} field={field} busy={busy} onChange={enter} /> : (
          <TextField
            key={`${kind.kind}:${way.way}:${name}`} {...all} label={label} hint={builtIn(hint ?? undefined)} disabled={busy} type={isSecret ? 'password' : 'text'} autoComplete="off" spellCheck={false} autoCapitalize="none" {...(isSecret && KEY_FIELD)}
            maxLength={MOST} enterKeyHint="go" className="w-full font-mono" data-chat-field={name} onChange={(event) => enter(event.target.value)}
          />
        )
      })}
      {way.fields.some(({ isSecret }) => isSecret) && <p className="text-label-sm text-secondary">{t('web.chatPrograms.connect.kept')}</p>}
      {way.asksThere && <p className="text-label-sm">{t('web.chatPrograms.connect.asksThere', { title })}</p>}
    </>
  )
  const rightsPart = way.rights.length > 0 && (
    <details className="min-w-0 text-label-sm" data-chat-all-rights="">
      <summary className="w-fit cursor-pointer rounded-sm py-1 font-medium outline-none focus-visible:ring-2 focus-visible:ring-accent max-sm:py-3">{t('web.chatPrograms.make.rights', { count: way.rights.length, title })}</summary>
      <div className="mt-2"><Rights rights={way.rights} name="all" /></div>
    </details>
  )
  return (
    <SettingsDialog
      name="chat-connect" wide="lg" scrollBody title={again ? t('web.chatPrograms.connect.againTitle', { name: programName(again) }) : t('web.chatPrograms.connect.title')}
      description={<p>{t(again ? 'web.chatPrograms.connect.againText' : 'web.chatPrograms.connect.text')}</p>} busy={busy} onClose={onClose} onSubmit={submit}
      actions={
        <>
          <SecondaryButton disabled={busy} onClick={onClose}>{t('cloud.common.cancel')}</SecondaryButton>
          <PrimaryButton type="submit" disabled={busy || !prepared} data-chat-connect-now="">{busy ? t('web.chatPrograms.connect.busy') : way.asksThere ? t('web.chatPrograms.connect.goThere', { title }) : t('web.chatPrograms.connect.do')}</PrimaryButton>
        </>
      }
    >
      <div ref={form} className="flex min-w-0 flex-col gap-5">
        {kinds.length > 1 && <Choice legend={t('web.chatPrograms.connect.which')} name="kind" value={kind.kind} options={kinds.map((one) => ({ value: one.kind, label: one.title }))} busy={busy} onPick={(next) => pick({ kind: next })} />}
        {guide && <p className="text-label-sm"><a href={guidePath(guide)} target="_blank" rel="noopener" className={OUTSIDE}>{t('web.chatPrograms.connect.guide', { title })}</a></p>}
        {!again && <p className="text-label-sm text-secondary" data-chat-tried="">{t('web.chatPrograms.connect.tried', { title })}</p>}
        {kind.ways.length > 1 && (
          <Choice
            legend={t(way.fileAfter ? 'web.chatPrograms.way.signsIn' : 'web.chatPrograms.way.which', { title })} name="way" value={way.way} busy={busy} onPick={(next) => pick({ way: next })}
            options={kind.ways.map((one) => ({ value: one.way, label: wayLabel(one, title, t), ...(wayHint(one) && { hint: t(wayHint(one)!, { title }) }) }))}
          />
        )}
        {way.fileAfter ? (
          <>
            <Step n={1} title={t(again ? 'web.chatPrograms.bot.againTitle' : 'web.chatPrograms.bot.title')}>
              <p className="text-label-sm">{t(again ? 'web.chatPrograms.bot.againText' : 'web.chatPrograms.bot.text')}</p>
              {state.status === 'loading' && <SettingsLoading />}
              {state.status === 'error' && <LoadFailed error={state.error} onRetry={reload} />}
              {prepared && <ToldValues><ToldValue copy name="chat-endpoint" label={t('web.chatPrograms.bot.address')} value={prepared.address} /></ToldValues>}
              {rightsPart}
            </Step>
            <Step n={2} title={t('web.chatPrograms.bot.enter')}>
              {fieldsPart}
              {!again && <p className="text-label-sm">{t('web.chatPrograms.bot.after')}</p>}
            </Step>
          </>
        ) : way.hasFile ? (
          <>
            <Step n={1} title={t(again ? 'web.chatPrograms.make.againTitle' : 'web.chatPrograms.make.title', { title })}>
              <p className="text-label-sm">{t(again ? 'web.chatPrograms.make.againText' : 'web.chatPrograms.make.text', { title })}</p>
              {state.status === 'loading' && <SettingsLoading />}
              {state.status === 'error' && <LoadFailed error={state.error} onRetry={reload} />}
              {file && (
                <div className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-2">
                  {makes && <a href={makes} target="_blank" rel="noopener noreferrer" className={`inline-flex min-h-9 items-center gap-1.5 text-label-sm max-sm:min-h-11 ${OUTSIDE}`} data-chat-make=""><ExternalLink aria-hidden="true" className="size-4 shrink-0" />{t('web.chatPrograms.make.open', { title })}</a>}
                  <SecondaryButton className="min-h-9 gap-1.5 !px-3 !text-label-sm max-sm:min-h-11" onClick={() => saveBlobAs(new Blob([file.text], { type: file.type }), file.name)} data-chat-file=""><Download aria-hidden="true" className="size-4 shrink-0" />{t('web.chatPrograms.make.file')}</SecondaryButton>
                </div>
              )}
              {rightsPart}
            </Step>
            <Step n={2} title={t('web.chatPrograms.make.enter')}>{fieldsPart}</Step>
          </>
        ) : (
          <div className="flex min-w-0 flex-col gap-4">
            {state.status === 'error' && <LoadFailed error={state.error} onRetry={reload} />}
            {fieldsPart}
          </div>
        )}
        {error !== null && firstWrong === undefined && <div data-chat-refused=""><ProblemNotice problem={chatProblem(error, title)} /></div>}
      </div>
    </SettingsDialog>
  )
}
