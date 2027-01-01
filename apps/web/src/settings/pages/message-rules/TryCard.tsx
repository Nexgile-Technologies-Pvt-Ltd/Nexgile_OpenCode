/** **Try it** (CTL-13): what the rules make of a text and of a file. Nothing of either is kept. */
import { useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { FlaskConical, Paperclip, X } from 'lucide-react'
import { MESSAGE_RULE_LIMITS as L, type MessageGap, type MessageRuleList, type TriedMessage } from '@nexgile/platform-client'
import { formatNumber, formatBytes } from '../../../format'
import { PrimaryButton, SecondaryButton } from '../../../pages/page-parts'
import { platform } from '../../../shell/platform'
import { ProblemNotice } from '../../components/ProblemNotice'
import { SettingsCard } from '../../components/SettingsCard'
import type { SettingsProblem } from '../../settings-errors'
import { foundWords } from './model'
import { HiddenText, ThenPill } from './parts'
import { ruleProblem } from './problems'

const BOX = 'min-w-0 whitespace-pre-wrap rounded-md border border-border bg-background px-3 py-2 text-label-sm leading-7 wrap-anywhere'

const THEN_KEYS: Record<TriedMessage['then'], string> = {
  pass: 'web.settings.messages.try.pass',
  hide: 'web.settings.messages.try.hide',
  ask: 'web.settings.messages.try.ask',
  refuse: 'web.settings.messages.try.refuse',
}
const GAP_KEYS: Record<MessageGap, string> = {
  picture: 'web.settings.messages.gap.picture',
  too_large: 'web.settings.messages.gap.tooLarge',
  not_readable: 'web.settings.messages.gap.notReadable',
  subject: 'web.settings.messages.gap.subject',
  service: 'web.settings.messages.gap.service',
  pattern: 'web.settings.messages.gap.pattern',
  names: 'web.settings.messages.gap.names',
}
const SAID_KEYS: Record<TriedMessage['services'][number]['said'], string> = {
  yes: 'web.settings.messages.service.yes',
  no: 'web.settings.messages.service.no',
  changed: 'web.settings.messages.service.changed',
  away: 'web.settings.messages.service.away',
}

interface Picked {
  name: string
  size: number
  content: string
}
/** Base64 of a file, made by the browser itself: five megabytes in a loop would hold the page up. */
const read = (file: File): Promise<string> =>
  new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result).replace(/^[^,]*,?/, ''))
    reader.onerror = () => reject(reader.error ?? new Error('the file could not be read'))
    reader.readAsDataURL(file)
  })

/** `rulesAre`: another one for each change of the rules, so that an answer of before says that it is one. */
export function TryCard({ orgId, sets, rulesAre }: { orgId: string; sets: MessageRuleList['sets']; rulesAre: string }) {
  const { t } = useTranslation()
  const id = useId()
  const [text, setText] = useState('')
  const [file, setFile] = useState<Picked | null>(null)
  const [setId, setSetId] = useState('')
  const [isBusy, setBusy] = useState(false)
  const [problem, setProblem] = useState<SettingsProblem | null>(null)
  const [tried, setTried] = useState<{ result: TriedMessage; rulesAre: string; what: string } | null>(null)
  const chooser = useRef<HTMLInputElement>(null)
  const turn = useRef(0)
  /** The button that took the file out is gone then: the one that adds another has the focus. */
  const isTakenOut = useRef(false)
  const isEmpty = text.trim() === '' && file === null
  const what = `${setId}\n${file?.name ?? ''}\n${file?.content.length ?? 0}\n${text}`
  const isOld = tried !== null && (tried.rulesAre !== rulesAre || tried.what !== what)

  async function pick(one: File | undefined) {
    if (!one) return
    setProblem(null)
    if (one.size > L.tryFile) return setProblem({ key: 'web.settings.messages.try.fileTooLarge', values: { size: formatBytes(L.tryFile) } })
    if (one.size === 0) return setProblem({ key: 'web.settings.messages.try.fileEmpty' })
    try {
      setFile({ name: one.name, size: one.size, content: await read(one) })
    } catch {
      setProblem({ key: 'web.settings.messages.try.fileUnread' })
    }
  }
  async function submit() {
    if (isBusy || isEmpty) return
    const mine = ++turn.current
    setBusy(true)
    setProblem(null)
    try {
      const result = await platform.call('messageRules.try', { params: { orgId }, body: { text, ...(file && { file: { name: file.name, content: file.content } }), setId: setId || null } })
      if (mine === turn.current) setTried({ result, rulesAre, what })
    } catch (error) {
      if (mine === turn.current) setProblem(ruleProblem(error))
    } finally {
      if (mine === turn.current) setBusy(false)
    }
  }
  return (
    <form noValidate onSubmit={(event) => { event.preventDefault(); void submit() }}>
      <SettingsCard id="settings-messages-try" icon={FlaskConical} title={t('web.settings.messages.try.title')} subtitle={t('web.settings.messages.try.hint')}>
        <div className="flex min-w-0 flex-col gap-1.5">
          <label htmlFor={`${id}-text`} className="text-label-sm font-medium">{t('web.settings.messages.try.text')}</label>
          <textarea
            id={`${id}-text`} rows={3} dir="auto" value={text} maxLength={L.tryText} placeholder={t('web.settings.messages.try.example')} spellCheck={false} onChange={(event) => setText(event.target.value)}
            className="max-h-72 rounded-md border border-[color:var(--border-control)] bg-background px-3 py-2 text-label-sm text-foreground outline-none placeholder:text-tertiary focus-visible:ring-2 focus-visible:ring-accent" data-try-text=""
          />
        </div>
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <input ref={chooser} type="file" className="sr-only" tabIndex={-1} aria-label={t('web.settings.messages.try.file')} onChange={(event) => { void pick(event.target.files?.[0]); event.target.value = '' }} data-try-file="" />
          {file
            ? (
                <span className="inline-flex min-w-0 items-center gap-1 rounded-md border border-border bg-sunken ps-2.5 text-label-sm" data-try-picked={file.name}>
                  <Paperclip aria-hidden="true" className="size-3.5 shrink-0" />
                  <bdi className="min-w-0 wrap-anywhere">{file.name}</bdi>
                  <span className="shrink-0 text-secondary">{formatBytes(file.size)}</span>
                  <button type="button" className="grid size-8 shrink-0 place-items-center rounded-md text-secondary outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-accent max-sm:size-11 pointer-coarse:size-11" aria-label={t('web.settings.messages.try.takeOut', { name: file.name })} onClick={() => { isTakenOut.current = true; setFile(null) }}>
                    <X aria-hidden="true" className="size-3.5" />
                  </button>
                </span>
              )
            : (
                <SecondaryButton
                  ref={(button) => { if (button && isTakenOut.current) { isTakenOut.current = false; button.focus() } }} className="gap-1.5 max-sm:min-h-11 pointer-coarse:min-h-11" onClick={() => chooser.current?.click()}
                >
                  <Paperclip aria-hidden="true" className="size-4 shrink-0" />{t('web.settings.messages.try.addFile')}
                </SecondaryButton>
              )}
          {sets.length > 0 && (
            <label className="flex min-w-0 items-center gap-2 text-label-sm">
              <span className="sr-only">{t('web.settings.messages.whereLabel')}</span>
              <select value={setId} onChange={(event) => setSetId(event.target.value)} className="h-10 min-w-0 max-w-full rounded-md border border-[color:var(--border-control)] bg-background px-2 text-label-sm max-sm:h-11 pointer-coarse:h-11" data-try-set="">
                <option value="">{t('web.settings.messages.try.everywhere')}</option>
                {sets.map((set) => <option key={set.id} value={set.id}>{t('web.settings.messages.try.inSet', { name: set.name })}</option>)}
              </select>
            </label>
          )}
          <PrimaryButton type="submit" className="ms-auto max-sm:min-h-11 pointer-coarse:min-h-11" aria-disabled={isBusy || isEmpty || undefined} data-try="">{t(isBusy ? 'web.settings.messages.try.busy' : 'web.settings.messages.try.do')}</PrimaryButton>
        </div>
        <ProblemNotice problem={problem} inline />
        {/* what came of it is said; the whole text would be read out for minutes */}
        <p role="status" className={tried ? 'text-label-sm font-medium' : 'sr-only'} data-tried={tried?.result.then}>{tried ? `${t(THEN_KEYS[tried.result.then])}${isOld ? ` ${t('web.settings.messages.try.old')}` : ''}` : ''}</p>
        {tried && <Result {...tried.result} isOld={isOld} />}
      </SettingsCard>
    </form>
  )
}

function Result({ text, file, found, gaps, services, tookMs, isOld }: TriedMessage & { isOld: boolean }) {
  const { t } = useTranslation()
  return (
    <div className={`flex min-w-0 flex-col gap-3 ${isOld ? 'opacity-70' : ''}`} data-tried-old={isOld || undefined}>
      {text.length > 0 && <div dir="auto" className={BOX} data-tried-text=""><HiddenText pieces={text} /></div>}
      {file && (
        <div className="flex min-w-0 flex-col gap-1.5">
          <p className="text-label-sm text-secondary"><bdi className="wrap-anywhere">{file.name}</bdi></p>
          {file.text && <div dir="auto" className={`${BOX} max-h-80 overflow-y-auto`} tabIndex={0} role="group" aria-label={file.name} data-tried-file=""><HiddenText pieces={file.text} />{file.more && <span className="text-secondary"> … {t('web.settings.messages.try.more')}</span>}</div>}
        </div>
      )}
      {found.length > 0 && (
        <ul className="flex min-w-0 flex-col divide-y divide-border text-label-sm" aria-label={t('web.settings.messages.try.found')}>
          {found.map(({ rule, kind, did, count }) => (
            <li key={`${rule.id}:${kind}`} className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 py-1.5" data-tried-found={kind}>
              <span className="min-w-0 flex-1 basis-40 wrap-anywhere">{t('web.settings.messages.try.times', { what: foundWords(kind, t), number: formatNumber(count), count })} <bdi className="text-secondary">{rule.name}</bdi></span>
              <ThenPill then={did} />
            </li>
          ))}
        </ul>
      )}
      {services.map(({ rule, said, ms, problem }, i) => (
        <p key={i} className="text-label-sm wrap-anywhere" data-tried-service={said}>{t(SAID_KEYS[said], { name: rule, ms: formatNumber(ms) })}{problem && ` ${t('web.settings.messages.service.why', { why: problem })}`}</p>
      ))}
      {gaps.map(({ gap, rule }) => <p key={`${gap}:${rule}`} className="text-label-sm text-secondary wrap-anywhere" data-tried-gap={gap}>{t(GAP_KEYS[gap], { name: rule ?? '' })}</p>)}
      <p className="text-caption text-secondary">{t('web.settings.messages.try.took', { ms: formatNumber(Math.max(1, Math.round(tookMs))) })}</p>
    </div>
  )
}
