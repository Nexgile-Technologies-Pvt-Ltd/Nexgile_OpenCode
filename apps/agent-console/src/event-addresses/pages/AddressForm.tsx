/** The form in which an administrator says how another system signs its events, which of them are taken, and which value of the run stands where in the message. Nothing of it needs a new release. */
import { type ReactNode, useEffect, useId, useMemo, useRef, useState } from 'react'
import type { ObjectData } from '@nexgile/agent-spec/schema'
import { ApiError } from '../../api/client.ts'
import { type TextKey, withLateTexts } from '../../i18n/index.ts'
import type { AreaOfMe } from '../../pages/index.ts'
import { idOf, newName } from '../../schedules/names.ts'
import { SHARED_CHOICE } from '../../secrets/shared.ts'
import { OpenPage } from '../../shell/OpenPage.tsx'
import { type SettingButtonProps, useSending, waitsId } from '../../settings/pages/SettingButtons.tsx'
import { fieldOf } from '../../starts/input.ts'
import { GoAway } from '../../starts/pages/GoAway.tsx'
import { useNewOne } from '../../starts/pages/use-new-one.ts'
import { WhichWorkflow } from '../../starts/pages/WhichWorkflow.tsx'
import { areaPath } from '../../state/address.ts'
import { useConsole, useTexts } from '../../state/console.tsx'
import { Button } from '../../ui/Button.tsx'
import { CopyText } from '../../ui/CopyText.tsx'
import { Link } from '../../ui/Link.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { visible } from '../../ui/outside.ts'
import { Field } from '../../ui/PageField.tsx'
import { ReasonDialog } from '../../ui/ReasonDialog.tsx'
import { momentIn } from '../../ui/time.ts'
import { useFocusAfterDrawing } from '../../ui/use-focus.ts'
import { useHeard } from '../../ui/Voice.tsx'
import { type AddressDraft, type AddressValue, type Choices, draftOf, emptyDraft, isSame, needsSecret, type OneAddress, placeOf, type Problems, read } from '../form.ts'
import { messageKey } from '../messages.ts'
import { settingWords } from '../setting-words.ts'
import { nameOf } from '../words.ts'
import { MappingPart } from './MappingPart.tsx'
import { SecretPart } from './SecretPart.tsx'
import { SendExample, type Sent } from './SendExample.tsx'
import { PLACES, SignFields } from './SignFields.tsx'
import { type Tried, TryWith, usePlaces } from './TryWith.tsx'
import { useLook } from './use-look.ts'

/** Loaded for a workflow that has something to choose: most have nothing. */
const CHOOSE = { path: 'addresses/choose', load: async () => (await withLateTexts(import('./ChoicePart.tsx'), 'addresses', 'choices', 'chosen', 'connect.kind', 'inbox.problem', 'starts.form')).ChoicePart }

export const ADDRESS_HEADING = 'address-heading'

interface Edit {
  draft: AddressDraft
  /** The number of the change on which it was made. Null: there was none. */
  base: number | null
}
/** What nobody has saved yet stays while the person looks at another page. */
const kept = new Map<string, Edit>()

const NOTHING = { type: 'object', properties: {} } as unknown as ObjectData
type Wrong = ReadonlyMap<string, ReactNode>
const NONE: Wrong = new Map()

export interface AddressFormProps {
  area: AreaOfMe
  me: { id: string }
  choices: Choices
  /** Null: a new one. */
  one: OneAddress | null
  /** With which message it is tried. */
  tried: Tried
  /** When the page heard last what holds. */
  at: number | null
  refresh(): void
  /** `id`: the one that was kept. */
  onSaved(text: TextKey, id: string): void
  onRemoved(text: TextKey): void
  onSent(sent: Sent): void
  /** Somebody is asked whether to take it away: true, and false when they go back. */
  onGoing?(is: boolean): void
}

export function AddressForm({ area, me, choices, one, tried, at, refresh, onSaved, onRemoved, onSent, onGoing }: AddressFormProps) {
  const texts = useTexts()
  const { t, language } = texts
  const { client } = useConsole()
  const box = useRef<HTMLDivElement>(null)
  const focusOn = useFocusAfterDrawing()
  const same = useId()
  const address = one?.address ?? null
  const setting = one?.setting ?? null
  const isOwn = address === null || address.isOwn
  const place = `${area.id}/${address?.id ?? ''}`
  const inputOf = (workflow: string): ObjectData => (choices.workflows.find((it) => `${it.package}/${it.workflow}` === workflow)?.input ?? (one?.input as unknown) ?? NOTHING) as ObjectData
  const saved = useMemo(() => (one ? draftOf(one, inputOf(`${one.address.package}/${one.address.workflow}`)) : emptyDraft()), [JSON.stringify([address?.id, address?.version, one?.value, setting?.change?.number]), choices])
  const [edit, setKept] = useState<Edit | null>(() => kept.get(place) ?? null)
  const [wrong, setWrong] = useState<Wrong>(NONE)
  const [isAsking, setAsking] = useState(false)

  const draft = edit?.draft ?? saved
  const input = inputOf(draft.workflow)
  const connections = choices.workflows.find((it) => `${it.package}/${it.workflow}` === draft.workflow)?.connections
  const number = setting?.change?.number ?? null
  const isChanged = edit !== null && !isSame(saved, draft, input, isOwn, connections)

  // the name of a new one is made here once, so the same request sent again makes no second one
  const names = useRef(new Map<string, string>())
  if (address === null && draft.workflow !== '' && !names.current.has(draft.workflow)) names.current.set(draft.workflow, newName(draft.workflow))
  const name = address?.name ?? names.current.get(draft.workflow) ?? ''

  const found = read(draft, input, isOwn, connections)
  // what the package says is the standard way, and a new one can be looked at before it has a title
  const toLookAt: AddressValue | undefined = name === '' || draft.form === '' ? undefined : found.value === null ? { sign: { form: 'standard' } } : found.value.title === '' ? { ...found.value, title: '-' } : found.value
  const { look, isNow } = useLook(area.id, name, toLookAt, tried.message)
  const places = usePlaces(tried, isNow ? look : null)

  const setEdit = (next: Edit | null): void => {
    if (next) kept.set(place, next)
    else kept.delete(place)
    setKept(next)
  }
  /** What stood there as wrong at this field is not any more. */
  const heal = (field: string): void => setWrong((before) => (before.size === 0 ? before : new Map([...before].filter(([it]) => it !== field && !it.startsWith(`${field}.`)))))
  const set = (field: string, part: Partial<AddressDraft>): void => {
    heal(field)
    setEdit({ draft: { ...draft, ...part }, base: edit ? edit.base : number })
  }
  const undo = (): void => {
    setEdit(null)
    setWrong(NONE)
  }
  useEffect(() => {
    if (!isChanged) return
    // the browser asks before it throws away what nobody has saved
    const stay = (event: BeforeUnloadEvent): void => event.preventDefault()
    window.addEventListener('beforeunload', stay)
    return () => window.removeEventListener('beforeunload', stay)
  }, [isChanged])
  useHeard(() => (address !== null && isChanged ? t('schedules.unsaved') : ''))

  const said = (message: string): ReactNode => {
    const key = messageKey(message)
    return key ? t(key) : <span lang="en">{asSentence(visible(message))}</span>
  }
  const ofForm = (problems: Problems): Wrong => new Map([...problems].map(([field, key]) => [field, t(key)]))
  const ofRuntime = (problems: ReadonlyArray<{ field: string; message: string }>): Wrong => new Map(problems.toReversed().map(({ field, message }) => [placeOf(field), said(message)]))
  /** A value of the run that is written in a way that no message can fill, so nobody can say what a message would do. */
  const notReady = (problems: ReadonlyArray<{ field: string; message: string }>): { title: string; why: ReactNode } | null => {
    const [found] = problems.flatMap(({ field, message }) => {
      const [part, value] = placeOf(field).split('.')
      return part === 'input' && value !== undefined && Object.hasOwn(input.properties, value) ? [{ title: visible(fieldOf(value, input.properties[value]!, true).title), why: said(message) }] : []
    })
    return found ?? null
  }
  const show = (problems: Wrong): void => {
    setWrong(problems)
    if (problems.size > 0) focusOn(() => firstWrong(box.current!))
  }
  /** False: something is missing, and the form says what. */
  const isReady = (): boolean => {
    const problems: Wrong = new Map([...(isNow && look ? ofRuntime(look.problems) : []), ...ofForm(found.problems)])
    show(problems)
    return problems.size === 0
  }

  const heard = useNewOne(area.id, `eventAddresses.${name}`, () => client('event_addresses.get', { params: { area: area.id, address: idOf(name) } }))
  const forSending: SettingButtonProps = {
    area: area.id, me: me.id, at: one ? at : heard.at, refresh: one ? refresh : heard.ask,
    setting: setting ?? { name: `eventAddresses.${name}`, value: null, from: 'nothing', file: null, may: 'free', second: choices.twoPeople ? 'always' : 'never', forRuns: 'at_once', change: null, problem: null },
    proposals: one?.waits && setting ? [{ name: setting.name, by: one.waits.by, reason: one.waits.reason }] : [],
  }
  const sending = useSending(forSending)
  const became = useRef<'changed' | 'waits'>('changed')
  const send = async (reason: string): Promise<void> => {
    const value = found.value ?? (forSending.setting.file === null ? null : { sign: { form: 'standard' } })
    const params = { area: area.id, name: forSending.setting.name }
    try {
      await sending.send((replaces) => (value === null ? client('settings.back', { params, body: { to: 0, replaces, reason } }) : client('settings.set', { params, body: { value, replaces, reason } })))
      became.current = sending.waits() ? 'waits' : 'changed'
    } catch (error) {
      // nobody else knows this name: it is there from the request whose answer got lost
      if (one === null && error instanceof ApiError && (error.reason === 'behind' || error.reason === 'waits_already')) return void (became.current = error.reason === 'behind' ? 'changed' : 'waits')
      if (error instanceof ApiError && error.fields.length > 0) show(ofRuntime(error.fields))
      throw error
    }
  }
  const isBehind = edit !== null && one !== null && number !== edit.base
  const other = isBehind && setting?.change && (
    <Notice title={t('addresses.behind', { who: setting.change.by.name === null ? t('shell.somebody') : visible(setting.change.by.name), at: momentIn(language, Date.parse(setting.change.at)) })}>
      <p className="wrap-anywhere">{t('changes.reason.is', { reason: visible(setting.change.reason) })}</p>
      <p>{t('schedules.behind.next')}</p>
    </Notice>
  )
  const waits = sending.offBecause !== null
  const wrongOf = (field: string): ReactNode => wrong.get(field) ?? null
  const inInput = [...wrong].filter(([field]) => field.startsWith('input.')).map(([field, text]) => [field.slice('input.'.length), text] as const)
  const shared = { draft, wrongOf, set }
  const shownEvent = tried.message !== null && look?.events?.[0]?.isTaken ? look.events[0] : null
  return (
    <div ref={box} className="space-y-4">
      {waits && one?.waits && (
        <Notice>
          <span id={waitsId(forSending.setting.name)}>{t('changes.waits')}</span>{' '}
          <Link to={areaPath(area.id, 'changes')} className="font-medium underline underline-offset-2">
            {t('schedules.toChanges')}
          </Link>
        </Notice>
      )}
      {address === null ? (
        <>
          <WhichWorkflow
            workflows={choices.workflows}
            chosen={draft.workflow}
            error={wrongOf('workflow')}
            // the title of the workflow, as long as nobody has written another one. Its fields are others
            onChoose={(workflow, title, before) => set('workflow', { workflow, fields: {}, connections: {}, ...((draft.title.trim() === '' || draft.title === before) && { title }) })}
          />
          <Title {...shared} />
        </>
      ) : (
        <TheAddress address={address.address} />
      )}
      <SignFields {...shared} choices={choices} takesKey={address !== null && saved.form === 'access_key'} places={places} />
      {one === null ? (
        <>
          {needsSecret(draft) && <OpenPage page={SHARED_CHOICE} area={area} chosen={draft.named === '' ? null : draft.named} choose={(named) => set('secret', { named: named ?? '' })} error={wrongOf('secret')} />}
          {draft.named === '' && <p className="text-label text-secondary">{t('addresses.form.new.secret')}</p>}
        </>
      ) : (
        <SecretPart area={area} address={one.address} mayChange={one.mayChange && one.address.state !== 'gone'} isOther={draft.form !== saved.form} own={saved.named !== draft.named ? null : () => set('secret', { named: '' })} isOwnNext={saved.named !== '' && draft.named === ''} at={at} refresh={refresh} />
      )}
      <Take {...shared} names={tried.names} />
      {draft.workflow !== '' && (
        <MappingPart
          input={input}
          draft={draft}
          event={shownEvent}
          isShape={tried.isShape}
          wrong={new Map(inInput)}
          wrongText={new Map(inInput.map(([field, text]) => [field, typeof text === 'string' ? text : t('schedules.wrong.value')]))}
          set={(part, field) => set(field, part)}
          forget={(field) => heal(`input.${field}`)}
        >
          <TryWith tried={tried} look={look} isOnly={draft.isOnly} notReady={isNow && look ? notReady(look.problems) : null} />
        </MappingPart>
      )}
      {draft.workflow !== '' && ((connections ?? []).length > 0 || Object.keys(draft.connections).length > 0) && <OpenPage page={CHOOSE} {...shared} all={connections ?? []} event={shownEvent} places={PLACES} />}
      <Limits {...shared} choices={choices} isOwn={isOwn} />
      {address !== null && isOwn && <Title {...shared} />}
      <div role="alert" className="empty:hidden">
        {wrong.has('input') && <Notice kind="bad">{wrongOf('input')}</Notice>}
        {address !== null && wrong.has('workflow') && <Notice kind="bad">{wrongOf('workflow')}</Notice>}
      </div>
      <div className={isChanged && one ? 'space-y-3 rounded-lg border border-info/40 bg-info-tint p-3' : 'space-y-3'}>
        {isChanged && one && <p className="text-label font-medium">{t('schedules.unsaved')}</p>}
        {!isAsking && other}
        <div className="flex flex-wrap items-center gap-3">
          <ReasonDialog
            label={t('schedules.keep')}
            look="main"
            offBecause={sending.offBecause ?? (one !== null && !isChanged && !isAsking ? same : null)}
            title={t(one ? 'addresses.keep.title' : 'addresses.keep.title.new', { title: address ? nameOf(address) : visible(draft.title.trim()) })}
            confirm={t('schedules.keep.now')}
            reasonLabel={t('changes.reason')}
            mayOpen={isReady}
            onOpen={() => {
              sending.open()
              setAsking(true)
            }}
            onClose={() => setAsking(false)}
            send={send}
            failed={(failure) => (
              <div className="space-y-3">
                {sending.failed(failure)}
                {other}
              </div>
            )}
            refresh={forSending.refresh}
            at={forSending.at}
            hasArrived={(failure) => {
              if (one === null) {
                if (heard.state) became.current = heard.state
                return heard.state !== null
              }
              if (!sending.hasArrived(failure)) return false
              became.current = sending.waits() ? 'waits' : 'changed'
              return true
            }}
            said={() => ''}
            onDone={() => {
              undo()
              refresh()
              onSaved(became.current === 'waits' ? 'addresses.said.waits' : one ? 'addresses.said.kept' : 'addresses.said.made', address?.id ?? idOf(name))
            }}
            stays={one !== null}
          >
            <p className="text-label wrap-anywhere">{settingWords(texts, { ...(found.value ?? { sign: { form: 'standard' } }), title: undefined })}</p>
            <ul className="list-disc space-y-1 ps-5 text-label">
              <li>{t('addresses.keep.more')}</li>
              {forSending.setting.second !== 'never' && <li>{t('changes.rule.second')}</li>}
            </ul>
          </ReasonDialog>
          {one?.mayAct && one.example && <SendExample area={area.id} one={one} example={one.example} isChanged={isChanged} refresh={refresh} onSent={onSent} />}
          <span id={same} className={one !== null && !isChanged ? 'text-label text-secondary' : 'sr-only'}>
            {one !== null && !isChanged && t('schedules.keep.same')}
          </span>
          {isChanged && <Button onClick={undo}>{t(one === null ? 'schedules.clear' : isBehind ? 'schedules.takeNew' : 'schedules.undo')}</Button>}
        </div>
      </div>
      {address && setting && (
        <GoAway
          {...forSending}
          setting={setting}
          title={nameOf(address)}
          isOwn={isOwn}
          more={MORE}
          onGoing={onGoing}
          onDone={() => {
            undo()
            refresh()
            if (isOwn && setting.file === null) onRemoved('addresses.said.removed')
            else onSaved('addresses.said.back', address.id)
          }}
        />
      )}
    </div>
  )
}

const MORE = { toFile: 'schedules.toFile.more', remove: 'addresses.remove.more', toPackage: 'addresses.toPackage.more' } as const satisfies Record<string, TextKey>
const FIELDS = ':is(input, select, textarea)'
/** In a row with several fields, the one that says it is wrong, and else the first. */
function firstWrong(box: HTMLElement): HTMLElement | null {
  const first = box.querySelector(`[aria-invalid="true"]${FIELDS}, [data-wrong]`)
  return first?.matches('[data-wrong]') ? first.querySelector<HTMLElement>(`[aria-invalid="true"]${FIELDS}`) ?? first.querySelector<HTMLElement>(FIELDS) ?? first.querySelector<HTMLElement>('button') : (first as HTMLElement | null)
}
const asSentence = (message: string): string => `${/^[a-z]/.test(message) ? 'This ' : ''}${message}${/[.!?]$/.test(message) ? '' : '.'}`

export function TheAddress({ address }: { address: string }) {
  const { t } = useTexts()
  return (
    <div>
      <p className="mb-1 text-label font-medium">{t('addresses.address')}</p>
      <CopyText text={address} name={t('addresses.address')} label={t('addresses.address.copy')} copied="addresses.address.copied" notCopied="shell.copied.not" />
    </div>
  )
}

interface PartProps {
  draft: AddressDraft
  wrongOf(field: string): ReactNode
  set(field: string, part: Partial<AddressDraft>): void
}

function Title({ draft, wrongOf, set }: PartProps) {
  const { t } = useTexts()
  return (
    <Field field="title" label={t('addresses.form.title')} error={wrongOf('title')}>
      {(shared) => <input {...shared} type="text" maxLength={200} autoComplete="off" value={draft.title} onChange={(event) => set('title', { title: event.target.value })} />}
    </Field>
  )
}

const EXAMPLE = 'order.returned'
/** `names`: of events that came to this address. */
function Take({ draft: { isOnly, take }, names, wrongOf, set }: PartProps & { names: readonly string[] }) {
  const { t } = useTexts()
  const wanted = take.split(',').map((one) => one.trim()).filter((one) => one !== '')
  const others = names.filter((name) => !wanted.includes(name)).slice(0, 12)
  return (
    <div className="space-y-2">
      <Field field="take.kind" label={t('addresses.form.take')} error={null}>
        {(shared) => (
          <select {...shared} value={isOnly ? 'only' : 'all'} onChange={({ target }) => set('take', { isOnly: target.value === 'only' })}>
            <option value="all">{t('addresses.form.take.all')}</option>
            <option value="only">{t('addresses.form.take.only')}</option>
          </select>
        )}
      </Field>
      {isOnly && (
        <Field field="take" label={t('addresses.form.take.names')} hint={t('addresses.form.take.names.hint')} error={wrongOf('take')}>
          {(shared) => <input {...shared} type="text" autoComplete="off" spellCheck={false} placeholder={EXAMPLE} value={take} onChange={({ target }) => set('take', { take: target.value })} />}
        </Field>
      )}
      {isOnly && others.length > 0 && (
        <div className="flex flex-wrap items-center gap-2 text-label">
          <span className="text-secondary">{t('addresses.form.take.came')}</span>
          {others.map((name) => (
            <Button key={name} aria-label={t('addresses.form.take.add', { event: visible(name) })} onClick={() => set('take', { take: [...wanted, name].join(', ') })}>
              <span aria-hidden>+</span> {visible(name)}
            </Button>
          ))}
        </div>
      )}
    </div>
  )
}

const LIMITS = [['most.kilobytes', 'kilobytes', 'mostKilobytes'], ['most.perMinute', 'perMinute', 'mostPerMinute'], ['keepDays', 'keepDays', 'keepDays']] as const
function Limits({ draft, choices: { limits }, isOwn, wrongOf, set }: PartProps & { choices: Choices; isOwn: boolean }) {
  const { t, language } = useTexts()
  const number = new Intl.NumberFormat(language === 'en' ? 'en-GB' : 'de-DE')
  const isWrong = LIMITS.some(([place]) => wrongOf(place) !== null)
  const [isOpen, setOpen] = useState(false)
  return (
    <details open={isOpen || isWrong} onToggle={({ currentTarget }) => setOpen(currentTarget.open)} className="text-label">
      <summary className="cursor-pointer py-1 underline underline-offset-2 pointer-coarse:py-3">{t('addresses.form.more')}</summary>
      <div className="mt-2 space-y-4">
        {LIMITS.map(([place, field, most]) => (
          <Field key={field} field={place} label={t(`addresses.form.${field}`)} hint={t(`addresses.form.${field}.hint`, { usual: number.format(limits[field]), most: number.format(limits[most]) })} error={wrongOf(place)}>
            {(shared) => <input {...shared} inputMode="numeric" maxLength={9} autoComplete="off" value={draft[field]} onChange={({ target }) => set(place, { [field]: target.value })} className={`${shared.className} max-w-40`} />}
          </Field>
        ))}
        {isOwn && (
          <label className="flex min-h-7 items-start gap-2 pointer-coarse:min-h-11">
            <input type="checkbox" className="mt-0.5 size-4 shrink-0" checked={draft.eachEvent} onChange={(event) => set('case', { eachEvent: event.target.checked })} />
            <span className="min-w-0">{t('addresses.form.eachEvent')}</span>
          </label>
        )}
      </div>
    </details>
  )
}
