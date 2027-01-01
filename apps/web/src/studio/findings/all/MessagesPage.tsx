/**
 * Who hears of findings, and how, `/o/:orgSlug/studio/findings/messages` (EVA-8, docs/agents/improve.md): each person chooses for themselves; whoever manages the
 * Runtimes fixes what everybody hears whom it is for, and looks after the chats that hear of it too. No message holds the sentence of a finding.
 */
import { useCallback, useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ArrowLeft, Plus } from 'lucide-react'
import { written } from '@nexgile/agent-spec/signs'
import { STUDIO_ALL_FINDINGS_LIMITS as L, STUDIO_FINDING_NEWS, type StudioFindingChat, type StudioFindingNews, type StudioFindingsTold, type StudioToldFixed, type StudioToldSet } from '@nexgile/platform-client'
import { browserTimeZone, formatDateTime, formatList, formatNumber, zoneName } from '../../../format'
import { PAGE_DESCRIPTION, PAGE_TITLE, PROJECT_BACK } from '../../../pages/page-headings'
import { DangerButton, PrimaryButton, SecondaryButton } from '../../../pages/page-parts'
import { SettingsDialog } from '../../../settings/components/SettingsDialog'
import { ToldValue, ToldValues } from '../../../settings/components/ToldValues'
import { LoadingRows } from '../../../shell/LoadingState'
import { useCurrentOrg } from '../../../shell/OrgRoute'
import { usePageHeadingFocus } from '../../../shell/page-heading'
import { platform } from '../../../shell/platform'
import { ShellLink } from '../../../shell/ShellLink'
import { useShellTitle } from '../../../shell/titles'
import { LINK, Problem, SaidHere } from '../../changes/parts'
import type { StudioClient } from '../../home-store'
import { NotAll } from '../../improve/parts'
import { findingsProblem, Refused } from '../problems'
import { FIELD } from '../../judges/parts'
import { CARD, SECTION_TITLE, STUDIO_PAGE } from '../../layout'
import { studioFindingsPath } from '../../paths'
import { useOnce } from '../../once'
import { useStep } from '../../release/parts'
import { useSeen } from '../../seen'
import { isUnanswered, untilGone } from '../../studio-errors'
import { useKeptFresh } from '../../tests/use-kept'
import { useWhileOn } from '../../while-on'
import { ChatDialog, HourSelect } from './ChatDialog'
import { ForEverybody } from './ToldCard'
import { CHAT_PROBLEMS, chatName, digestWhen, NEWS_WORDS } from './words'

const WAYS = [['inApp', 'studio.findings.told.notice'], ['email', 'studio.findings.told.email']] as const
type Way = (typeof WAYS)[number][0]
const CHECK = 'size-4 accent-[color:var(--accent-solid)] disabled:opacity-60'

interface GridProps {
  name: string
  label: string
  isOn(news: StudioFindingNews, way: Way): boolean
  /** Fixed for everybody: it is on, and nobody turns it off here. */
  isFixed?(news: StudioFindingNews, way: Way): boolean
  disabled: boolean
  onChange(news: StudioFindingNews, way: Way, isOn: boolean): void
}
/** What is told, and on which way: one box for each. */
function Grid({ name, label, isOn, isFixed = () => false, disabled, onChange }: GridProps) {
  const { t } = useTranslation()
  const id = useId()
  return (
    <table aria-label={label} className="w-full border-collapse text-label-sm" data-told-grid={name}>
      <thead><tr className="border-b border-border text-secondary"><th scope="col" className="py-2 pe-3 text-start font-medium">{t('studio.findings.told.column.what')}</th>{WAYS.map(([way, words]) => <th key={way} scope="col" className="w-20 px-1 py-2 text-center font-medium">{t(words)}</th>)}</tr></thead>
      <tbody>
        {STUDIO_FINDING_NEWS.map((news) => (
          <tr key={news} className="border-b border-border align-top last:border-0" data-news={news}>
            <th scope="row" className="py-2.5 pe-3 text-start font-normal wrap-anywhere"><span id={`${id}-${news}`} className="block font-medium">{t(NEWS_WORDS[news].what)}</span><span className="block text-secondary">{t(NEWS_WORDS[news].about)}</span>{WAYS.some(([way]) => isFixed(news, way)) && <span id={`${id}-${news}-fixed`} className="mt-1 flex"><ForEverybody /></span>}</th>
            {WAYS.map(([way, words]) => (
              <td key={way} className="px-1 py-1.5 text-center">
                <label className="inline-grid size-8 place-items-center max-sm:size-11"><input type="checkbox" checked={isOn(news, way) || isFixed(news, way)} disabled={disabled || isFixed(news, way)} aria-label={t('studio.findings.told.wayOf', { way: t(words), what: t(NEWS_WORDS[news].what) })} aria-describedby={isFixed(news, way) ? `${id}-${news}-fixed` : undefined} onChange={({ target }) => onChange(news, way, target.checked)} className={CHECK} data-way={`${news}:${way}`} /></label>
              </td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  )
}

function SaveRow({ isChanged, busy, name, onCancel }: { isChanged: boolean; busy: boolean; name: string; onCancel(): void }) {
  const { t } = useTranslation()
  if (!isChanged) return null
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-2" data-unsaved={name}>
      <PrimaryButton type="submit" disabled={busy} data-save={name}>{t(busy ? 'studio.findings.watch.saving' : 'studio.findings.watch.save')}</PrimaryButton>
      <SecondaryButton onClick={onCancel} disabled={busy}>{t('cloud.common.cancel')}</SecondaryButton>
    </div>
  )
}

interface PartProps {
  client: StudioClient
  orgId: string
  told: StudioFindingsTold
  /** Reads it again, or shows what the service just said. */
  onTold(told: StudioFindingsTold | null): void
}

/** What a person chooses. The clock that the hour is meant by is set by the page. */
const chosenIn = ({ digest, ...one }: StudioToldSet): string => JSON.stringify({ ...one, version: 0, digest: { ...digest, timeZone: '' } })

function ForMe({ client, orgId, told, onTold }: PartProps) {
  const { t } = useTranslation()
  const id = useId()
  const { mine, fixed } = told
  const [typed, setTyped] = useState<StudioToldSet | null>(null)
  const [isSaved, setSaved] = useState(false)
  const once = useOnce()
  const { busy, error, run, isDone } = useStep(() => onTold(null), findingsProblem)
  const now = typed ?? mine
  const [{ version }, orTold] = useSeen(mine, (one) => one.version, typed !== null)
  const isChanged = chosenIn(now) !== chosenIn(mine)
  const change = (next: StudioToldSet) => {
    setSaved(false)
    setTyped(next)
  }
  const save = () => void run('mine', async () => {
    // whoever changes when it comes means the clock where they are
    const timeZone = now.digest.atHour !== mine.digest.atHour || mine.version === 0 ? (browserTimeZone() ?? mine.digest.timeZone) : mine.digest.timeZone
    const body = { ...now, digest: { ...now.digest, timeZone }, version }
    const next = await orTold(once({ ...now, version: 0 }, (idempotencyKey, sent) => client.call('studio.findings.setTold', { params: { orgId }, body: sent }, { idempotencyKey }), body))
    setTyped(null)
    setSaved(true)
    onTold(next)
  })
  // no answer came, and what was read after that says that it is done
  if (typed !== null && !isChanged && isUnanswered(error)) {
    isDone()
    setTyped(null)
    setSaved(true)
  }
  const digestOn = now.digest.email || now.digest.inApp || fixed.digest.email || fixed.digest.inApp
  return (
    <section aria-labelledby={`${id}-title`} className={CARD} data-messages="mine">
      <h2 id={`${id}-title`} className={SECTION_TITLE}>{t('studio.findings.told.mine')}</h2>
      <form noValidate className="flex min-w-0 flex-col gap-4" onSubmit={(event) => { event.preventDefault(); if (isChanged && !busy) save() }}>
        <Grid name="mine" label={t('studio.findings.told.mine')} isOn={(news, way) => now[news][way]} isFixed={(news, way) => fixed[news][way]} disabled={busy !== null} onChange={(news, way, isOn) => change({ ...now, [news]: { ...now[news], [way]: isOn } })} />
        <div className="flex min-w-0 flex-wrap items-end gap-3">
          <div className="flex min-w-0 flex-col gap-1">
            <label htmlFor={`${id}-every`} className="text-label-sm font-medium">{t('studio.findings.told.howOften')}</label>
            <select id={`${id}-every`} value={now.digest.every} disabled={busy !== null || !digestOn} onChange={({ target }) => change({ ...now, digest: { ...now.digest, every: target.value as 'day' | 'week' } })} className={`${FIELD} h-10`} data-told-every="">
              <option value="day">{t('studio.findings.told.daily')}</option><option value="week">{t('studio.findings.told.weekly')}</option>
            </select>
          </div>
          <HourSelect id={`${id}-hour`} label={t('studio.findings.told.at')} value={now.digest.atHour} disabled={busy !== null || !digestOn} onChange={(atHour) => change({ ...now, digest: { ...now.digest, atHour } })} />
          <p className="pb-2.5 text-label-sm text-secondary" data-told-zone="">{t('studio.findings.told.zone', { zone: zoneName(mine.version === 0 ? (browserTimeZone() ?? mine.digest.timeZone) : mine.digest.timeZone) })}</p>
        </div>
        <fieldset disabled={busy !== null} className="flex min-w-0 flex-col gap-1.5">
          <legend className="pb-1 text-label-sm font-medium">{t('studio.findings.told.ofWhich')}</legend>
          {([[false, 'studio.findings.told.ofMine'], [true, 'studio.findings.told.ofAll']] as const).map(([ofAll, words]) => (
            <label key={words} className="flex min-w-0 items-start gap-2 text-label-sm max-sm:min-h-8"><input type="radio" name={`${id}-of`} checked={now.ofAll === ofAll} onChange={() => change({ ...now, ofAll })} className="mt-0.5 size-4 shrink-0 accent-[color:var(--accent-solid)]" data-of-all={String(ofAll)} /><span className="min-w-0 wrap-anywhere">{t(words)}</span></label>
          ))}
        </fieldset>
        <SaveRow name="mine" isChanged={isChanged} busy={busy !== null} onCancel={() => setTyped(null)} />
        <Refused error={error} />
        <SaidHere isResult>{isSaved && <p className="text-label-sm" data-saved="mine">{t('studio.findings.watch.did.saved')}</p>}</SaidHere>
      </form>
      <p className="text-label-sm text-secondary">{t('studio.findings.told.noWords')}</p>
    </section>
  )
}

function Fixed({ client, orgId, told, onTold }: PartProps) {
  const { t } = useTranslation()
  const id = useId()
  /** Only what was changed here. All else is as it holds now, also when somebody else sets it meanwhile. */
  const [typed, setTyped] = useState<ReadonlyMap<string, boolean>>(new Map())
  const [isSaved, setSaved] = useState(false)
  const once = useOnce()
  const { busy, error, run, isDone } = useStep(() => onTold(null), findingsProblem)
  const wayNow = (news: StudioFindingNews, way: 'inApp' | 'email') => typed.get(`${news} ${way}`) ?? told.fixed[news][way]
  const now = Object.fromEntries(STUDIO_FINDING_NEWS.map((news) => [news, { inApp: wayNow(news, 'inApp'), email: wayNow(news, 'email') }])) as StudioToldFixed
  const isChanged = STUDIO_FINDING_NEWS.some((news) => now[news].inApp !== told.fixed[news].inApp || now[news].email !== told.fixed[news].email)
  // no answer came, and what was read after that says that it is done
  if (typed.size > 0 && !isChanged && isUnanswered(error)) {
    isDone()
    setTyped(new Map())
    setSaved(true)
  }
  const save = () => void run('fixed', async () => {
    const next = await once([...typed], (idempotencyKey, body) => client.call('studio.findings.fixTold', { params: { orgId }, body }, { idempotencyKey }), { ...now, was: told.fixed })
    setTyped(new Map())
    setSaved(true)
    onTold(next)
  })
  return (
    <section aria-labelledby={`${id}-title`} className={CARD} data-messages="fixed">
      <h2 id={`${id}-title`} className={SECTION_TITLE}>{t('studio.findings.told.everybody')}</h2>
      <p className="text-label-sm text-secondary">{t('studio.findings.told.everybodyAbout')}</p>
      <form noValidate className="flex min-w-0 flex-col gap-4" onSubmit={(event) => { event.preventDefault(); if (isChanged && !busy) save() }}>
        <Grid name="fixed" label={t('studio.findings.told.everybody')} isOn={(news, way) => now[news][way]} disabled={busy !== null} onChange={(news, way, isOn) => { setSaved(false); setTyped((before) => { const next = new Map(before); if (isOn === told.fixed[news][way]) next.delete(`${news} ${way}`); else next.set(`${news} ${way}`, isOn); return next }) }} />
        <SaveRow name="fixed" isChanged={isChanged} busy={busy !== null} onCancel={() => setTyped(new Map())} />
        <Refused error={error} />
        <SaidHere isResult>{isSaved && <p className="text-label-sm" data-saved="fixed">{t('studio.findings.watch.did.saved')}</p>}</SaidHere>
      </form>
    </section>
  )
}

/** One chat: where it is, what it hears, and whether the last message arrived. */
function Chat({ chat, maySet, busy, said, onTry, onChange, onDelete }: { chat: StudioFindingChat; maySet: boolean; busy: string | null; said: string | null; onTry(): void; onChange(): void; onDelete(): void }) {
  const { t } = useTranslation()
  const { id, unit, host, tells, isOn, atHour, workedAt, problem } = chat
  const name = chatName(t, chat)
  const button = (what: string, words: string, press: () => void) => <SecondaryButton onClick={press} disabled={busy !== null} aria-label={t('studio.findings.chat.actOn', { act: t(words), name })} className="px-3 text-label-sm max-sm:min-h-11" data-chat-act={what}>{t(words)}</SecondaryButton>
  return (
    <li className="flex min-w-0 flex-col gap-2 py-3" data-chat={id} data-chat-on={String(isOn)}>
      <div className="flex min-w-0 flex-wrap items-start justify-between gap-x-4 gap-y-2">
        <div className="min-w-0 flex-1 basis-60 text-label-sm">
          <h3 dir="auto" className="text-label font-semibold wrap-anywhere">{name}</h3>
          <p dir="auto" className="text-secondary wrap-anywhere">{[host, unit ? written(unit.name) : t('studio.findings.chat.ofNoUnit')].join(' · ')}</p>
          <p className="wrap-anywhere">{!isOn ? t('studio.findings.chat.isOff') : t('studio.findings.chat.hears', { what: formatList(tells.map((news) => (news === 'digest' ? digestWhen(t, { every: 'day', atHour }) : t(NEWS_WORDS[news].what)))) })}</p>
          {!problem && workedAt && <p className="text-secondary">{t('studio.findings.chat.worked', { time: formatDateTime(workedAt) })}</p>}
        </div>
        {maySet && <div role="group" aria-label={name} className="flex flex-wrap gap-2">{button('try', busy === `try ${id}` ? 'studio.findings.chat.trying' : 'studio.findings.chat.try', onTry)}{button('change', 'studio.findings.chat.change', onChange)}{button('delete', 'studio.findings.chat.delete', onDelete)}</div>}
      </div>
      {problem && isOn && !said && <NotAll name={problem.why}>{t('studio.findings.chat.problem.said', { time: formatDateTime(problem.at), why: t(CHAT_PROBLEMS[problem.why]) })}</NotAll>}
      <SaidHere isResult>{said && <p className="text-label-sm" data-chat-tried="">{said}</p>}</SaidHere>
    </li>
  )
}

function Chats({ client, orgId, told, onTold }: PartProps) {
  const { t } = useTranslation()
  const id = useId()
  const [open, setOpen] = useState<{ what: 'add' } | { what: 'change' | 'delete'; chat: StudioFindingChat } | null>(null)
  const [secret, setSecret] = useState<string | null>(null)
  const [said, setSaid] = useState<{ id: string; words: string } | null>(null)
  const { busy, error, run } = useStep(() => onTold(null), findingsProblem)
  const { chats, maySet } = told
  const again = () => onTold(null)
  const tryIt = (chat: StudioFindingChat) => void run(`try ${chat.id}`, async () => {
    setSaid(null)
    const { problem } = await client.call('studio.findings.tryChat', { params: { orgId, chatId: chat.id } })
    setSaid({ id: chat.id, words: problem === null ? t('studio.findings.chat.arrived') : t(CHAT_PROBLEMS[problem]) })
    again()
  })
  const drop = (chat: StudioFindingChat) => void run('delete', async () => {
    await untilGone(client.call('studio.findings.deleteChat', { params: { orgId, chatId: chat.id } }))
    setOpen(null)
    again()
  })
  return (
    <section aria-labelledby={`${id}-title`} className={CARD} data-messages="chats" data-chats={chats.length}>
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-3">
        <h2 id={`${id}-title`} className={SECTION_TITLE}>{t('studio.findings.chat.title')}</h2>
        {maySet && chats.length < L.chats && <SecondaryButton onClick={() => { setSaid(null); setOpen({ what: 'add' }) }} className="gap-2" data-chat-add=""><Plus aria-hidden="true" className="size-4 shrink-0" />{t('studio.findings.chat.add')}</SecondaryButton>}
      </div>
      <p className="text-label-sm text-secondary">{t('studio.findings.chat.about')}</p>
      {maySet && chats.length >= L.chats && <p className="text-label-sm">{t('studio.findings.chat.full', { most: formatNumber(L.chats) })}</p>}
      {open?.what !== 'delete' && <Refused error={error} />}
      {chats.length === 0 ? <p className="text-label-sm" data-no-chats="">{t('studio.findings.chat.none')}</p> : (
        <ul role="list" className="flex min-w-0 flex-col divide-y divide-border">
          {chats.map((chat) => <Chat key={chat.id} chat={chat} maySet={maySet} busy={busy} said={said?.id === chat.id ? said.words : null} onTry={() => tryIt(chat)} onChange={() => { setSaid(null); setOpen({ what: 'change', chat }) }} onDelete={() => setOpen({ what: 'delete', chat })} />)}
        </ul>
      )}
      {(open?.what === 'add' || open?.what === 'change') && (
        <ChatDialog client={client} orgId={orgId} chat={open.what === 'change' ? open.chat : null} onClose={() => { setOpen(null); again() }} onSaved={(made) => { setOpen(null); setSecret(made); again() }} />
      )}
      {open?.what === 'delete' && (
        <SettingsDialog
          name="chat-delete" busy={busy !== null} title={t('studio.findings.chat.deleteTitle', { name: chatName(t, open.chat) })} description={<p>{t('studio.findings.chat.deleteText')}</p>} onClose={() => setOpen(null)} onSubmit={() => drop(open.chat)}
          actions={<><SecondaryButton onClick={() => setOpen(null)} disabled={busy !== null}>{t('common.cancel')}</SecondaryButton><DangerButton type="submit" disabled={busy !== null} data-chat-delete-yes="">{t('studio.findings.chat.delete')}</DangerButton></>}
        >
          <Refused error={error} />
        </SettingsDialog>
      )}
      {secret && (
        <SettingsDialog name="chat-secret" wide="lg" title={t('studio.findings.chat.secretTitle')} onClose={() => setSecret(null)} onSubmit={() => setSecret(null)} actions={<PrimaryButton type="submit">{t('common.close')}</PrimaryButton>}>
          <p className="text-label-sm">{t('studio.findings.chat.secretText')}</p>
          <ToldValues><ToldValue name="secret" label={t('studio.findings.chat.secret')} value={secret} copy /></ToldValues>
        </SettingsDialog>
      )}
    </section>
  )
}

function OpenMessages({ client }: { client: StudioClient }) {
  const { t } = useTranslation()
  const { orgId, slug } = useCurrentOrg()
  const heading = usePageHeadingFocus()
  useShellTitle('studio.findings.told.title')
  const { value, error, reading, again } = useKeptFresh(useCallback((signal: AbortSignal) => client.call('studio.findings.told', { params: { orgId } }, { signal }), [client, orgId]))
  // what the service said to a change is newer than what was read before it
  const [fresh, setFresh] = useState<{ after: unknown; told: StudioFindingsTold } | null>(null)
  const off = useWhileOn(error, orgId)
  if (off) return off
  const told = fresh && fresh.after === value ? fresh.told : value
  const part = { client, orgId, told: told!, onTold: (next: StudioFindingsTold | null) => (next ? setFresh({ after: value, told: next }) : again()) }
  return (
    <div className={STUDIO_PAGE} data-findings-messages="" data-ready={told && !reading ? '' : undefined}>
      <header className="flex min-w-0 flex-col items-start gap-3">
        <ShellLink href={studioFindingsPath(slug)} className={PROJECT_BACK} data-to-findings=""><ArrowLeft aria-hidden="true" className="size-4 text-accent rtl:rotate-180" />{t('studio.findings.title')}</ShellLink>
        <div className="flex min-w-0 max-w-5xl flex-col gap-1"><h1 ref={heading} tabIndex={-1} className={PAGE_TITLE}>{t('studio.findings.told.title')}</h1><p className={PAGE_DESCRIPTION}>{t('studio.findings.told.intro')}</p></div>
      </header>
      {error !== null && <Problem error={error} reading={reading} onRetry={again} />}
      {!told && error === null && <LoadingRows label={t('studio.findings.told.reading')} />}
      {told && (
        <div className="grid min-w-0 items-start gap-4 text-label lg:grid-cols-2">
          <ForMe {...part} />
          <div className="flex min-w-0 flex-col gap-4">
            {told.maySet && <Fixed {...part} />}
            <Chats {...part} />
            <p className="text-label-sm text-secondary"><a href="/account/notifications" className={`${LINK} inline-flex min-h-6 items-center`} data-to-account="">{t('studio.findings.told.toAccount')}</a></p>
          </div>
        </div>
      )}
    </div>
  )
}

/** Another organisation starts anew: nothing of the one before shows. */
export default function MessagesPage({ client = platform }: { client?: StudioClient }) {
  return <OpenMessages key={useCurrentOrg().orgId} client={client} />
}
