/** One chat program of the area: the address for its bot, the secrets of the bot, who answers there and where. The way to a first one is the same box, with what to do in the chat program first. */
import { type ReactNode, useEffect, useId, useMemo, useRef, useState } from 'react'
import { addressOf, ApiError, type Answer } from '../../api/client.ts'
import type { TextKey } from '../../i18n/index.ts'
import { SettingsOff } from '../../new-parts/SettingsOff.tsx'
import { maySee, type AreaOfMe } from '../../pages/index.ts'
import { SHARED_CHOICE, SHARED_SECRET } from '../../secrets/shared.ts'
import { OpenPage } from '../../shell/OpenPage.tsx'
import { GoBack, waitsId } from '../../settings/pages/SettingButtons.tsx'
import { useSettings } from '../../settings/pages/state.ts'
import { useAnswer, useConsole, useTexts } from '../../state/console.tsx'
import { Button, ButtonLink } from '../../ui/Button.tsx'
import { CopyText } from '../../ui/CopyText.tsx'
import { ErrorWords } from '../../ui/ErrorNotice.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { visible } from '../../ui/outside.ts'
import { KnownPart } from '../../ui/Page.tsx'
import { type Failure, ReasonDialog } from '../../ui/ReasonDialog.tsx'
import { momentIn } from '../../ui/time.ts'
import { useFocusAfterDrawing } from '../../ui/use-focus.ts'
import { Said, useHeard } from '../../ui/Voice.tsx'
import { useSaw } from '../../ui/use-saw.ts'
import { type Draft, draftOf, formOf, type Held, type HeldSecret, IN_CHANNELS, isSame, OVER_SOCKET, problemsOf, type ProgramForm, secretsOf, settingsOf } from '../form.ts'
import { Agreement } from './Agreement.tsx'
import { AnswersThere } from './AnswersThere.tsx'
import { BotSecret } from './BotSecret.tsx'
import { More, Reach, Rights, TextFields, Yes } from './Parts.tsx'
import { TestMessage } from './TestMessage.tsx'
import { WhoAnswers } from './WhoAnswers.tsx'

type Saved = Answer<'channels.save'>

export interface ChannelSettingsProps {
  area: AreaOfMe
  me: { id: string }
  channel: string
  close(): void
}

export function ChannelSettings({ area, me, channel, close }: ChannelSettingsProps) {
  const { t } = useTexts()
  const id = useId()
  const heading = useRef<HTMLHeadingElement>(null)
  const known = useAnswer('channels.get', { params: { area: area.id, channel } })
  // the table above, which has its state, and the links of the person below
  const list = useAnswer('channels.list', { params: { area: area.id } })
  const links = useAnswer('my_channel_links.list', { params: { area: area.id } })
  const { data } = known
  const refresh = (): void => {
    void known.refresh()
    void list.refresh()
    void links.refresh()
  }
  const title = data?.title ?? ''
  const isThere = data !== undefined
  useEffect(() => {
    if (isThere) heading.current?.focus()
  }, [isThere])
  const [done, setDone] = useState<{ text: TextKey } | null>(null)
  const form = formOf(channel)
  return (
    <section aria-labelledby={id} className="min-w-0 space-y-4 rounded-lg border bg-paper p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 ref={heading} tabIndex={-1} id={id} className="min-w-0 text-title break-words">
          {data && data.from === null ? t('channels.add.of', { channel: title }) : title || t('channels.settings')}
        </h2>
        <Button onClick={close}>{t('channels.close')}</Button>
      </div>
      <KnownPart known={known} isSecond>
        <Said when={done} className="empty:hidden">
          {done && <Notice kind="good">{t(done.text, { channel: title })}</Notice>}
        </Said>
        {data && form && list.data && (
          <OneProgram
            area={area}
            me={me}
            held={data}
            form={form}
            isRefused={list.data.channels.find((one) => one.channel === channel)?.state === 'login'}
            refresh={refresh}
            onDone={(text) => {
              setDone({ text })
              // the button that was pressed goes away
              heading.current?.focus()
            }}
          />
        )}
      </KnownPart>
    </section>
  )
}

interface OneProgramProps {
  area: AreaOfMe
  me: { id: string }
  held: Held
  form: ProgramForm
  /** The chat program does not take the login of the bot, so somebody comes to give another secret. */
  isRefused: boolean
  refresh(): void
  onDone(text: TextKey): void
}

interface Edit {
  draft: Draft
  /** The number of the change on which it was made. Null: there was none. */
  base: number | null
}
/** What the button of the box does. */
type Asks = 'add' | 'save' | 'secret'
/** What nobody has saved yet stays while the person looks at another page, except a secret. */
const kept = new Map<string, Edit>()
const NOTHING: ReadonlyMap<string, ReactNode> = new Map()
const ofName = ({ secrets }: Held, name: string): HeldSecret => secrets.find((one) => one.name === name) ?? { name, state: 'missing', named: null, changedBy: null, changedAt: null, until: null }

function OneProgram({ area, me, held, form, isRefused, refresh, onDone }: OneProgramProps) {
  const { t, language } = useTexts()
  const { client, address } = useConsole()
  const id = useId()
  const { channel, title, change: number, timeZone } = held
  const box = useRef<HTMLDivElement>(null)
  const focusOn = useFocusAfterDrawing()
  const place = `${area.id}/${channel}`
  const [edit, setKept] = useState<Edit | null>(() => kept.get(place) ?? null)
  const [given, setGiven] = useState<Readonly<Record<string, string>>>({})
  /** Of a new bot: the secrets of the area that stand for its own ones. */
  const [chosen, setChosen] = useState<Readonly<Record<string, string>>>({})
  const [replaced, setReplaced] = useState<ReadonlySet<string>>(() => new Set(isRefused ? [form.secrets[0]!.name] : []))
  const [agrees, setAgrees] = useState(false)
  const [wrong, setWrong] = useState(NOTHING)
  const { known: all, settings, proposals, shared } = useSettings(area, me, refresh)

  // a dialog that is open goes on with what it began, also when the page hears before it that it was done already
  const [asks, setAsks] = useState<Asks | 'remove' | null>(null)
  const mayChange = maySee({ needs: 'channels.save' }, area.roles) && held.canChange
  const mayGive = maySee({ needs: 'channels.put_secret' }, area.roles)
  const saved = useMemo(() => draftOf(language, form, held.settings), [language, form, held.settings])
  const draft = edit?.draft ?? saved
  const isOther = !isSame(form, saved, draft)
  const isOtherBot = form.bot !== undefined && held.from !== null && saved.texts[form.bot]!.toLowerCase() !== draft.texts[form.bot]!.trim().toLowerCase()
  const secrets = secretsOf(form, draft, (name) => ofName(held, name).state !== 'missing')
  const needsAddress = draft.yes[OVER_SOCKET] !== true
  // what stands in a field that the switch has taken away is not sent
  const own = Object.fromEntries(Object.entries(given).filter(([name, value]) => value.trim() !== '' && chosen[name] === undefined && secrets.some((one) => one.name === name)))
  const named: Record<string, string | null> = Object.fromEntries(secrets.flatMap(({ name }): Array<[string, string | null]> => (chosen[name] !== undefined ? [[name, chosen[name]]] : name in own && ofName(held, name).named !== null ? [[name, null]] : [])))
  const hasSecret = Object.keys({ ...own, ...named }).length > 0
  const isChanged = isOther || hasSecret
  const does = asks !== null && asks !== 'remove' ? asks : held.from === null ? 'add' : isOther || Object.keys(named).length > 0 ? 'save' : 'secret'
  const isNew = does === 'add'
  const isOnlySecret = does === 'secret'

  const setDraft = (at: string, next: Partial<Draft>): void => {
    heal(at)
    const draft: Draft = { ...(edit?.draft ?? saved), ...next }
    const now = isSame(form, saved, draft) && JSON.stringify(saved.texts) === JSON.stringify(draft.texts) ? null : { draft, base: edit?.base ?? number }
    if (now) kept.set(place, now)
    else kept.delete(place)
    setKept(now)
  }
  const heal = (at: string): void => setWrong((before) => (before.has(at) ? new Map([...before].filter(([one]) => one !== at)) : before))
  const undo = (): void => {
    kept.delete(place)
    setKept(null)
    setGiven({})
    setChosen({})
    setAgrees(false)
    setReplaced(new Set())
    setWrong(NOTHING)
  }
  useEffect(() => {
    if (!isChanged) return
    // the browser asks before it throws away what nobody has saved
    const stay = (event: BeforeUnloadEvent): void => event.preventDefault()
    window.addEventListener('beforeunload', stay)
    return () => window.removeEventListener('beforeunload', stay)
  }, [isChanged])
  useHeard(() => (!isNew && isChanged ? t('channels.unsaved') : ''))

  const show = (problems: ReadonlyMap<string, ReactNode>): void => {
    setWrong(problems)
    if (problems.size > 0) focusOn(() => box.current?.querySelector<HTMLElement>('[aria-invalid="true"]:is(input, select, textarea), [aria-invalid="true"] input'))
  }
  const isReady = (): boolean => {
    if (isOnlySecret) return true
    const problems = problemsOf(form, draft)
    const all = new Map([...problems].map(([at, text]) => [at, t(text)]))
    if (isNew && held.agreement && !agrees) all.set('agrees', t('channels.agreement.missing', { channel: title }))
    show(all)
    return all.size === 0
  }
  /** What the Runtime said about a field stands at that field too, for when the dialog is closed. */
  const sayAt = (error: ApiError): void =>
    show(new Map(error.fields.flatMap(({ field, message }) => {
      const at = nameIn(field)
      return at === null ? [] : [[at, <span key={at} lang="en">{visible(asSentence(message))}</span>] as const]
    })))

  const setting = settings.find((one) => one.name === `channels.${channel}`)
  const isBehind = edit !== null && number !== edit.base
  const other = isBehind && setting?.change && (
    <Notice title={t('channels.behind', { who: visible(setting.change.by.name ?? setting.change.by.id), at: momentIn(language, Date.parse(setting.change.at), timeZone) })}>
      <p className="wrap-anywhere">{t('changes.reason.is', { reason: visible(setting.change.reason) })}</p>
      <p>{t('connect.behind.next')}</p>
    </Notice>
  )
  const done = useRef<Pick<Saved, 'state'> | null>(null)
  const sent = useRef<number | null>(null)
  /** Behind the dialog nobody reads that somebody was faster: then the Runtime refuses, the dialog says it, and the next press saves over it. */
  const saw = useSaw(number)
  const send = async (reason: string): Promise<void> => {
    done.current = null
    sent.current = saw.saw
    const params = { area: area.id, channel }
    try {
      if (isOnlySecret) {
        for (const [secret, value] of Object.entries(own)) await client('channels.put_secret', { params: { ...params, secret }, body: { value } }).catch((error: unknown) => { throw ofSecret(error, secret) })
        done.current = { state: 'changed' }
      } else done.current = await saw.send((replaces) => client('channels.save', { params, body: { settings: settingsOf(form, draft), secrets: own, named, replaces, reason, ...(isNew && held.agreement && { agrees }) } }))
    } catch (error) {
      if (error instanceof ApiError) sayAt(error)
      throw error
    }
  }
  const hasArrived = ({ reason }: Failure): boolean => {
    // nobody knows whether a secret alone arrived. Sending it once more does no harm
    if (isOnlySecret) return false
    const change = setting?.change
    const isThere = change != null && change.number > (sent.current ?? 0) && change.by.id === me.id && change.reason === reason
    if (isThere) done.current ??= { state: 'changed' }
    return isThere
  }
  const replace = (name: string): void => {
    setReplaced((before) => new Set([...before, name]))
    focusOn(() => box.current?.querySelector<HTMLElement>(`[data-field="secret.${name}"] :is(input, textarea)`))
  }
  const askMore = (): void => {
    void all.refresh()
    refresh()
  }
  const isLocked = !mayChange
  const makesApp = held.appLink !== null && (
    <ButtonLink href={held.appLink} target="_blank" rel="noreferrer" look={held.isReady ? 'usual' : 'main'}>
      {t('channels.makeApp', { channel: title })}
    </ButtonLink>
  )
  const addressLabel = t(form.tellsAddress ? 'channels.address.told' : 'channels.address', { channel: title })
  const saidOnDone = isOnlySecret ? 'channels.said.secret' : isNew ? 'channels.said.added' : 'channels.said.saved'

  return (
    <div ref={box} className="space-y-4">
      {isLocked && <Notice>{held.from !== 'file' && maySee({ needs: 'channels.save' }, area.roles) ? <SettingsOff area={area} says="channels.closed.off" /> : t(held.from === 'file' ? 'connect.closed.file' : 'connect.closed')}</Notice>}
      {(isNew || (form.isSavedFirst && !held.isReady)) && (
        <ol className="list-decimal space-y-1 ps-5 text-label">
          {form.steps.map((step) => (
            <li key={step}>{t(step)}</li>
          ))}
        </ol>
      )}
      {!held.isReady && makesApp && (
        <div>
          {makesApp}
          {isOther && <p className="mt-1 text-label text-secondary">{t('channels.makeApp.saved')}</p>}
        </div>
      )}
      {needsAddress && (
        <>
          <div>
            <h3 className="mb-1 text-label font-medium">{addressLabel}</h3>
            <CopyText text={held.address} name={addressLabel} label={t('channels.address.copy')} copied="channels.address.copied" notCopied="shell.copied.not" />
          </div>
          <Reach held={held} hasLine={OVER_SOCKET in draft.yes} isTold={form.tellsAddress === true} />
        </>
      )}
      {form.rights && <Rights channel={title} rights={held.rights} why={form.rights} />}
      {!isNew && held.agreement && <Agreement area={area} held={held} agreement={held.agreement} at={all.at} refresh={askMore} onDone={onDone} />}

      {form.fields.length > 0 && <TextFields fields={form.fields} draft={draft} isLocked={isLocked} wrong={wrong} set={(name, text) => setDraft(name, { texts: { ...draft.texts, [name]: text } })} />}
      {secrets.map((field) => (
        <BotSecret
          key={field.name}
          // one whose app is made with these settings has none yet
          field={isNew && form.isSavedFirst ? { ...field, isNeeded: undefined } : field}
          // the ones of another bot are of no use to it
          secret={isOtherBot ? { ...ofName(held, field.name), state: 'missing' } : ofName(held, field.name)}
          mayGive={mayGive && (!isNew || mayChange)}
          isOpen={replaced.has(field.name)}
          value={given[field.name] ?? ''}
          error={wrong.get(`secret.${field.name}`) ?? null}
          isChosen={chosen[field.name] !== undefined}
          choice={isNew && mayChange && (
            <OpenPage
              page={SHARED_CHOICE}
              area={area}
              of={secrets.length > 1 ? t(field.label) : null}
              chosen={chosen[field.name] ?? null}
              choose={(one) => {
                heal(`secret.${field.name}`)
                setChosen((before) => Object.fromEntries([...Object.entries(before).filter(([name]) => name !== field.name), ...(one === null ? [] : [[field.name, one] as const])]))
              }}
            />
          )}
          sharing={!isNew && !isOtherBot && (
            <OpenPage
              page={SHARED_SECRET}
              area={area}
              place={`channels.${channel}#${field.name}`}
              title={t(field.label)}
              named={ofName(held, field.name).named}
              hasOwn={ofName(held, field.name).state === 'kept'}
              mayChange={mayChange && held.from === 'page' && !isChanged}
              at={all.at}
              refresh={askMore}
              own={() => replace(field.name)}
            />
          )}
          timeZone={timeZone}
          change={(value) => {
            heal(`secret.${field.name}`)
            setGiven((before) => ({ ...before, [field.name]: value }))
          }}
          open={(isOpen) => {
            if (isOpen) return replace(field.name)
            setReplaced((before) => new Set([...before].filter((one) => one !== field.name)))
            setGiven((before) => Object.fromEntries(Object.entries(before).filter(([one]) => one !== field.name)))
          }}
        />
      ))}
      {!isNew && !held.isReady && !hasSecret && <Notice kind="bad">{t('channels.secret.needed')}</Notice>}

      <WhoAnswers held={held} chosen={draft.agents} isLocked={isLocked} error={wrong.get('agents') ?? null} set={(agents) => setDraft('agents', { agents })} />
      <div className="space-y-2">
        {!form.isForOne && <Yes name={IN_CHANNELS} label={t('channels.inChannels')} hint={t('channels.inChannels.hint')} isOn={draft.yes[IN_CHANNELS]!} isLocked={isLocked} error={wrong.get(IN_CHANNELS) ?? null} set={(isOn) => setDraft(IN_CHANNELS, { yes: { ...draft.yes, [IN_CHANNELS]: isOn } })} />}
        {form.yes.map(({ name, label, hint, needsSameSignIn }) => {
          const cannot = needsSameSignIn === true && !held.canKnowPeople
          return (
            <Yes key={name} name={name} label={t(label)} hint={cannot ? t('channels.knowsPeople.cannot') : hint && t(hint)} isOn={draft.yes[name]!} isLocked={isLocked || (cannot && !draft.yes[name])} error={wrong.get(name) ?? null} set={(isOn) => setDraft(name, { yes: { ...draft.yes, [name]: isOn } })} />
          )
        })}
      </div>
      {!form.isForOne && <AnswersThere channel={title} draft={draft} isLocked={isLocked} wrong={wrong} set={setDraft} />}
      {form.more.length > 0 && (
        <More label={t(form.moreLabel)} isOpen={form.more.some(({ name, usual = '' }) => !['', usual].includes(draft.texts[name]!) || wrong.has(name))}>
          <TextFields fields={form.more} draft={draft} isLocked={isLocked} wrong={wrong} set={(name, text) => setDraft(name, { texts: { ...draft.texts, [name]: text } })} />
        </More>
      )}

      {isNew && held.agreement && (
        <Yes
          name="agrees"
          label={t('channels.agreement.agree', { channel: title })}
          hint={t('channels.agreement.hint', { channel: title })}
          isOn={agrees}
          isLocked={isLocked}
          error={wrong.get('agrees') ?? null}
          set={(isOn) => {
            heal('agrees')
            setAgrees(isOn)
          }}
        />
      )}

      {(does === asks || (isNew ? mayChange : isChanged)) && (
        <div className={isNew ? '' : 'space-y-3 rounded-lg border border-info/40 bg-info-tint p-3'}>
          {!isNew && <p className="text-label font-medium">{t('channels.unsaved')}</p>}
          {other}
          <div className="flex flex-wrap gap-3">
            <ReasonDialog
              label={t(isOnlySecret ? 'connect.secret.save' : isNew ? 'channels.add.now' : 'connect.save')}
              look="main"
              offBecause={!isOnlySecret && proposals.some((one) => one.name === `channels.${channel}`) ? waitsId(`channels.${channel}`) : null}
              title={t(isOnlySecret ? 'connect.secret.save.title' : isNew ? 'channels.add.title' : 'channels.save.title', { name: title, channel: title })}
              confirm={t(isOnlySecret ? 'connect.secret.save.now' : isNew ? 'channels.add.now' : 'connect.save.now')}
              reasonLabel={isOnlySecret ? null : t('changes.reason')}
              mayOpen={isReady}
              onOpen={() => {
                saw.open()
                done.current = null
                setAsks(does)
              }}
              onClose={() => setAsks(null)}
              send={send}
              failed={(failure) => (
                <div className="space-y-3">
                  <WhyNot form={form} failure={failure} isOnlySecret={isOnlySecret} />
                  {other}
                </div>
              )}
              refresh={askMore}
              at={all.at}
              hasArrived={hasArrived}
              said={() => (done.current?.state === 'waits' ? t('changes.said.waits') : '')}
              onDone={() => {
                onDone(done.current?.state === 'waits' ? 'changes.said.waits' : saidOnDone)
                undo()
                askMore()
              }}
              stays
              goesAway
            >
              <ul className="list-disc space-y-1 ps-5 text-label">
                <li>{t(isOnlySecret ? 'channels.save.secret' : 'channels.save.when')}</li>
                {isOtherBot && <li>{t('channels.save.otherBot')}</li>}
                {!isOnlySecret && !hasSecret && (isNew || isOtherBot) && <li>{t(form.isSavedFirst ? 'channels.save.secretLater' : 'channels.save.noSecret', { channel: title })}</li>}
              </ul>
            </ReasonDialog>
            {isChanged && <Button onClick={undo}>{t(isBehind ? 'connect.takeNew' : 'connect.undo')}</Button>}
          </div>
        </div>
      )}

      {(asks === 'remove' || held.from !== null) && (
        <div className="flex flex-wrap items-start gap-3">
          {maySee({ needs: 'channels.test' }, area.roles) && held.agreement?.by !== null && <TestMessage area={area.id} channel={held} look={isChanged || !held.isReady ? 'usual' : 'main'} isInBox />}
          {held.hasAppFile && maySee({ needs: 'channels.app_file' }, area.roles) && (
            <ButtonLink href={address.base + addressOf('channels.app_file', { area: area.id, channel })} download>
              {t('channels.appFile')}
            </ButtonLink>
          )}
          {held.isReady && makesApp}
          {(asks === 'remove' || (held.from === 'page' && mayChange)) && setting && (
            <GoBack
              {...shared}
              onOpen={() => setAsks('remove')}
              onClose={() => setAsks(null)}
              refresh={askMore}
              setting={setting}
              to={0}
              words={{ label: t('channels.remove'), title: t('channels.remove.title', { channel: title }), confirm: t('channels.remove.now'), more: <p className="text-label">{t('channels.remove.more')}</p>, said: '' }}
              onDone={() => {
                onDone('channels.removed')
                undo()
                askMore()
              }}
            />
          )}
        </div>
      )}
      <p className="text-label text-secondary" id={`${id}-tried`}>
        {t('channels.tried', { channel: title })}
      </p>
    </div>
  )
}

/** Its route calls the secret "value". */
const ofSecret = (error: unknown, name: string): unknown =>
  error instanceof ApiError ? new ApiError(error.status, error.code, error.message, error.fields.map((one) => ({ ...one, field: `secrets.${name}` })), error.requestId, error.reason) : error

/** The Runtime names what is wrong, "is missing", or says a whole sentence. */
const asSentence = (message: string): string => (/^[a-z]/.test(message) ? `This ${message}${/[.!?]$/.test(message) ? '' : '.'}` : message)
/** `settings.appId` and `secrets.secret` of an answer, by the name of the field here. Null: it is about no single field. */
function nameIn(field: string): string | null {
  const [part, name] = field.split('.')
  return part === 'secrets' && name ? `secret.${name}` : part === 'settings' && name ? name : null
}

/** `reason` of the answer. */
const REASONS: Readonly<Record<string, TextKey>> = {
  behind: 'changes.refused.behind',
  waits_already: 'changes.refused.waits',
  locked: 'changes.refused.locked',
  only_in_file: 'changes.refused.locked',
  unchanged: 'changes.refused.unchanged',
  not_usable: 'connect.refused.notUsable',
  wrong_secret: 'connect.refused.secret',
}

function WhyNot({ form, failure: { error, isHeard }, isOnlySecret }: { form: ProgramForm; failure: Failure; isOnlySecret: boolean }) {
  const { t } = useTexts()
  if (error === null) return <Notice kind="bad">{t(isOnlySecret && isHeard ? 'connect.secret.unsure' : isHeard ? 'shell.notDone' : 'changes.unsure')}</Notice>
  const words = REASONS[error.reason ?? '']
  if (!words && error.fields.length === 0) return <ErrorWords error={error} />
  const labels = new Map<string, TextKey>([...form.fields, ...form.more, ...form.yes].map(({ name, label }) => [name, label]))
  for (const { name, label } of form.secrets) labels.set(`secret.${name}`, label)
  labels.set('agents', 'channels.agents')
  labels.set('approvals', 'channels.answers.approvals')
  return (
    <Notice kind="bad" title={t(words ?? 'connect.refused.notUsable')}>
      {error.fields.length > 0 && (
        <ul className="mt-1 list-disc space-y-1 ps-5">
          {error.fields.map(({ field, message }, index) => {
            const label = labels.get(nameIn(field) ?? '')
            return (
              <li key={index} className="wrap-anywhere">
                {label && `${t(label)}: `}
                {/* the Runtime says what is wrong with a value, and it speaks English */}
                <span lang="en">{visible(message)}</span>
              </li>
            )
          })}
        </ul>
      )}
    </Notice>
  )
}
