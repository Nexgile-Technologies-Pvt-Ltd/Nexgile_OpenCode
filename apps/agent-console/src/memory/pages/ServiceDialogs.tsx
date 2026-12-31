/** What an administrator does with a memory service of another company: connects one, gives its key, stops a move, brings the memory back, and gives up waiting for it. */
import { type ReactNode, useRef, useState } from 'react'
import { ApiError, type Client } from '../../api/client.ts'
import type { TextKey } from '../../i18n/index.ts'
import type { AreaOfMe } from '../../pages/index.ts'
import { SHARED_CHOICE } from '../../secrets/shared.ts'
import { OpenPage } from '../../shell/OpenPage.tsx'
import { Refused } from '../../settings/pages/Refused.tsx'
import { type Shown, useConsole, useTexts } from '../../state/console.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { visible } from '../../ui/outside.ts'
import { Field } from '../../ui/PageField.tsx'
import { type Failure, ReasonDialog } from '../../ui/ReasonDialog.tsx'
import { Segments } from '../../ui/Segments.tsx'
import { Tick } from '../../ui/Tick.tsx'
import { useFocusAfterDrawing } from '../../ui/use-focus.ts'
import { type Call, type DraftField, draftFor, fieldsOf, isOptional, type Kept, KEY_WAYS, missingIn, needsAddress, type Offer, PROBLEMS, type ServiceDraft, type SignInWay, titleOf, TRY_TAKES, usedOf, whereOf, type WhereKept } from '../service.ts'
import { CheckOutput, linesIn, WithoutCalls } from './ServiceTrial.tsx'

export interface ServiceDialogProps {
  area: AreaOfMe
  known: Shown<WhereKept>
  /** Where the focus goes when the button is not there any more. */
  toCard(): HTMLElement | null
}
type OfNow = ServiceDialogProps & { now: WhereKept }
type OfService = ServiceDialogProps & { service: Kept }

/** Whoever waits longer than that for a new entry is told so. */
const SLOW_MS = 5_000
const NOTHING_WRONG: ReadonlyMap<DraftField, TextKey> = new Map()
/** The first one that is wrong. */
const WRONG = '[aria-invalid="true"]:is(input, select)'

/** Why a service or its key was not taken. `isTrial`: nothing of the area has left, because the Runtime tried it with a made-up entry only. */
function NotTaken({ failure, isTrial = false, address }: { failure: Failure; isTrial?: boolean; address?: string }) {
  const { t } = useTexts()
  const { error } = failure
  const words = error?.reason ? PROBLEMS[error.reason] : undefined
  if (!error || !words) return <Refused failure={failure} />
  return (
    <Notice kind="bad" title={t(words)}>
      {error.reason === 'wrong' && address && <CheckOutput address={address} lines={linesIn(error.fields)} />}
      {/* what a service lacks stands in the form, in the language of the page */}
      {!['wrong', 'lacks'].includes(error.reason!) && error.fields.map(({ message }) => (
        // the Runtime says what the service has answered, and it speaks English
        <p key={message} lang="en" className="mt-1 wrap-anywhere">
          {visible(message)}
        </p>
      ))}
      {error.fields.some(({ field }) => field === 'talks') && <p className="mt-1">{t('memoryService.talks.problem')}</p>}
      {isTrial && <p className="mt-1">{t('memoryService.problem.nothing')}</p>}
    </Notice>
  )
}

export function ConnectService({ area, known, toCard, now, offer }: OfNow & { offer: Offer }) {
  const { t } = useTexts()
  const { client } = useConsole()
  const box = useRef<HTMLDivElement>(null)
  const focusOn = useFocusAfterDrawing()
  const [draft, setDraft] = useState<ServiceDraft>(() => draftFor(offer))
  const [wrong, setWrong] = useState(NOTHING_WRONG)
  const done = useRef<{ waits: boolean; isSlow: boolean }>({ waits: false, isSlow: false })
  const named = titleOf(offer)
  const title = 'key' in named ? t(named.key) : visible(named.title)
  const isOwn = offer.vendor === null
  const from = usedOf(now)
  const set = (next: Partial<ServiceDraft>, ...healed: DraftField[]): void => {
    setDraft({ ...draft, ...next })
    setWrong(new Map([...wrong].filter(([field]) => !healed.includes(field))))
  }
  const say = (field: DraftField): string | null => {
    const key = wrong.get(field)
    return key ? t(key) : null
  }
  const isReady = (): boolean => {
    const missing = missingIn(offer, draft)
    setWrong(missing)
    if (missing.size > 0) focusOn(() => box.current?.querySelector<HTMLElement>(WRONG))
    return missing.size === 0
  }
  const own = draft.keys[draft.way]
  const setKey = (text: string): void => set({ keys: { ...draft.keys, [draft.way]: text } }, 'key')
  const plain = { spellCheck: false, autoComplete: 'off', autoCapitalize: 'none', dir: 'ltr' } as const
  return (
    <ReasonDialog
      label={t('memoryService.connect')}
      named={`${t('memoryService.connect')}: ${title}`}
      confirmLook="main"
      title={isOwn ? t('memoryService.connect.title.own') : t('memoryService.connect.title', { service: title })}
      confirm={t('memoryService.connect.now')}
      reasonLabel={t('changes.reason')}
      isForm
      onOpen={() => {
        // what somebody has filled in before stays, except the key and the yes
        setDraft({ ...draft, keys: { ...draft.keys, value: '' }, lacks: [], doesWithout: false, isAgreed: false })
        setWrong(NOTHING_WRONG)
        done.current = { waits: false, isSlow: false }
      }}
      onClose={() => setDraft((last) => ({ ...last, keys: { ...last.keys, value: '' } }))}
      isReady={isReady}
      send={async (reason) => {
        const body = { ...whereOf(offer, draft), textsLeaveTheNetwork: true as const, replaces: offer.change, reason }
        const { state, foundAfterMs } = await client('memory.connect_service', { params: { area: area.id, service: offer.id }, body }, { timeoutMs: TRY_TAKES }).catch((error: unknown) => {
          // the form asks about them then, and the words of the person stay
          if (error instanceof ApiError && error.reason === 'lacks') setDraft((last) => ({ ...last, lacks: linesIn(error.fields).flatMap(({ id, is }) => (is === 'missing' && isCall(id) ? [id] : [])), doesWithout: false }))
          throw error
        })
        done.current = { waits: state === 'waits', isSlow: state === 'connected' && (foundAfterMs === null ? offer.promises.foundAfter !== null : foundAfterMs > SLOW_MS) }
      }}
      failed={(failure) => <NotTaken failure={failure} isTrial address={draft.address.trim()} />}
      refresh={() => void known.refresh()}
      at={known.at}
      said={() => (done.current.waits ? t('changes.said.waits') : [t('memoryService.connect.said'), done.current.isSlow && t('memoryService.connect.slow')].filter(Boolean).join(' '))}
      onDone={() => void known.refresh()}
      goesAway={toCard}
    >
      <div ref={box} className="space-y-4">
        <p className="text-label">{t('memoryService.connect.what', { count: now.entries })}</p>
        {from && <p className="text-label">{t('memoryService.connect.from', { from: visible(from.title) })}</p>}
        {!isOwn && <p className="text-label text-secondary">{t('memoryService.connect.tried')}</p>}
        {needsAddress(offer) && (
          <Field field="address" label={t('memoryService.address')} hint={isOwn ? t('memoryService.address.company', { example: offer.addressExample }) : offer.address === null ? t('memoryService.address.own', { example: offer.addressExample }) : t('memoryService.address.hint')} error={say('address')}>
            {(shared) => <input {...shared} {...plain} value={draft.address} maxLength={2000} inputMode="url" aria-required onChange={(event) => set({ address: event.target.value, lacks: [], doesWithout: false }, 'address')} />}
          </Field>
        )}
        {offer.signIn.length > 1 && (
          <Field field="signIn" label={t('memoryService.signIn')} hint={draft.signIn === 'key' ? undefined : t('memoryService.signIn.hint')} error={null}>
            {(shared) => (
              <select {...shared} value={draft.signIn} onChange={(event) => set({ signIn: event.target.value as SignInWay }, 'key', 'tenant', 'client')}>
                {offer.signIn.map((way) => (
                  <option key={way} value={way}>
                    {t(`memoryService.signIn.${way}`)}
                  </option>
                ))}
              </select>
            )}
          </Field>
        )}
        {fieldsOf(offer, draft.signIn).map((field) => {
          const { name, example, choices } = field
          const list = `${offer.id}-${name}`
          return (
            <div key={name}>
              <Field field={name} label={t(`memoryService.field.${name}`)} hint={t(isOptional(field, draft.signIn) ? 'memoryService.field.optional' : 'memoryService.field.hint', { example })} error={say(name)}>
                {(shared) => <input {...shared} {...plain} value={draft.place[name] ?? ''} maxLength={500} aria-required={!isOptional(field, draft.signIn)} {...(choices.length > 0 && { list })} onChange={(event) => set({ place: { ...draft.place, [name]: event.target.value } }, name)} />}
              </Field>
              {choices.length > 0 && (
                <datalist id={list}>
                  {choices.map((one) => (
                    <option key={one} value={one} />
                  ))}
                </datalist>
              )}
            </div>
          )
        })}
        {draft.signIn === 'key' && <OpenPage page={SHARED_CHOICE} area={area} chosen={draft.named} choose={(named) => set({ named }, 'key')} error={draft.named === null ? null : say('key')} />}
        {draft.signIn === 'key' && draft.named === null && (
          <>
            <div className="space-y-2">
              <p aria-hidden className="text-label font-medium">
                {t('memoryService.keyWay')}
              </p>
              <Segments label={t('memoryService.keyWay')} field="keyWay" options={KEY_WAYS.map((way) => ({ id: way, name: t(`memoryService.keyWay.${way}`) }))} chosen={draft.way} onChoose={(way) => set({ way, keys: { ...draft.keys, value: '' } }, 'key')} />
            </div>
            {draft.way === 'value' ? (
              <KeyField value={own} set={setKey} error={say('key')} offer={offer} />
            ) : (
              <Field key={draft.way} field="key" label={t('memoryService.place')} hint={t(draft.way === 'vault' ? 'memoryService.place.vault' : draft.way === 'google' ? 'memoryService.place.google' : 'memoryService.place.name')} error={say('key')}>
                {(shared) => <input {...shared} {...plain} value={own} maxLength={1000} aria-required onChange={(event) => setKey(event.target.value)} />}
              </Field>
            )}
          </>
        )}
        {!needsAddress(offer) && (
          <Field field="address" label={t('memoryService.address.other')} hint={t('memoryService.address.region', { example: offer.addressExample })} error={null}>
            {(shared) => <input {...shared} {...plain} value={draft.address} maxLength={2000} inputMode="url" onChange={(event) => set({ address: event.target.value }, 'address')} />}
          </Field>
        )}
        {offer.talks && <Tick field="talks" label={t('memoryService.talks.connect', { service: visible(offer.talks.title) })} hint={t('memoryService.talks.what')} error={null} isOn={draft.talks} set={(talks) => set({ talks, isAgreed: false }, 'agreed')} />}
        {draft.lacks.length > 0 && (
          <div className="space-y-2 rounded-lg border border-subtle px-3 py-2 text-label">
            <p className="font-medium">{t('memoryService.without')}</p>
            <WithoutCalls calls={draft.lacks} />
            <Tick field="without" label={t('memoryService.without.agree')} error={null} isOn={draft.doesWithout} set={(doesWithout) => set({ doesWithout })} />
          </div>
        )}
        <Tick field="agreed" label={isOwn ? t('memoryService.yes.own') : t(draft.talks && offer.talks ? 'memoryService.yes.talks' : 'memoryService.yes', { service: title })} error={say('agreed')} isOn={draft.isAgreed} set={(isAgreed) => set({ isAgreed }, 'agreed')} />
      </div>
    </ReasonDialog>
  )
}

const isCall = (id: string): id is Call => id === 'find' || id === 'list' || id === 'forget'

function KeyField({ value, set, error, offer }: { value: string; set(text: string): void; error: string | null; offer: Pick<Offer, 'keyAt' | 'keyForm'> | undefined }) {
  const { t } = useTexts()
  const form = offer?.keyForm
  return (
    <div>
      <Field field="key" label={t('memoryService.key')} hint={[form && t(`memoryService.key.${form}`), t('memoryService.key.hint')].filter(Boolean).join(' ')} error={error}>
        {(shared) => <input {...shared} type="password" autoComplete="new-password" spellCheck={false} maxLength={20_000} aria-required value={value} onChange={(event) => set(event.target.value)} />}
      </Field>
      {offer?.keyAt && (
        <a href={offer.keyAt} target="_blank" rel="noopener noreferrer" className="mt-1 inline-flex min-h-6 items-center text-label underline underline-offset-2 pointer-coarse:min-h-11">
          {t('memoryService.key.where')}
        </a>
      )}
    </div>
  )
}

/** For the service that the area has already, such as after the company has made a new key there. */
export function GiveKey({ area, known, now: { offers }, service }: OfNow & OfService) {
  const { t } = useTexts()
  const { client } = useConsole()
  const box = useRef<HTMLDivElement>(null)
  const focusOn = useFocusAfterDrawing()
  const [value, setValue] = useState('')
  const [isMissing, setMissing] = useState(false)
  /** When the key was given that held as the dialog opened. */
  const before = useRef(service.keyGivenAt)
  const isFirst = service.key === 'missing' && service.secret === null
  /** It uses a secret of the area, and gets its own again: a change of its setting. */
  const isAgain = service.secret !== null
  const waits = useRef(false)
  const name = visible(service.title)
  return (
    <ReasonDialog
      label={t(isAgain ? 'memoryService.giveKey.own' : isFirst ? 'memoryService.giveKey' : 'memoryService.giveKey.other')}
      confirmLook="main"
      title={t(isFirst ? 'memoryService.giveKey.title.first' : 'memoryService.giveKey.title', { service: name })}
      confirm={t('memoryService.giveKey.now')}
      reasonLabel={isAgain ? t('changes.reason') : null}
      isForm
      onOpen={() => {
        setValue('')
        setMissing(false)
        before.current = service.keyGivenAt
      }}
      onClose={() => setValue('')}
      isReady={() => {
        const lacks = value.trim() === ''
        setMissing(lacks)
        if (lacks) focusOn(() => box.current?.querySelector<HTMLElement>(WRONG))
        return !lacks
      }}
      send={async (reason) => {
        const { state } = await client('memory.give_service_key', { params: { area: area.id }, body: { value: value.trim(), service: service.id, ...(isAgain && { reason }) } }, { timeoutMs: TRY_TAKES })
        waits.current = state === 'waits'
      }}
      failed={(failure) => <NotTaken failure={failure} />}
      refresh={() => void known.refresh()}
      at={known.at}
      hasArrived={() => service.keyGivenAt !== null && service.keyGivenAt !== before.current}
      said={() => t(waits.current ? 'changes.said.waits' : 'memoryService.giveKey.said')}
      onDone={() => void known.refresh()}
    >
      <div ref={box} className="space-y-4">
        {!isFirst && <p className="text-label">{t('memoryService.giveKey.what')}</p>}
        <KeyField
          value={value}
          set={(text) => {
            setValue(text)
            setMissing(false)
          }}
          error={isMissing ? t('memoryService.key.missing') : null}
          offer={offers.find(({ id }) => id === service.id)}
        />
      </div>
    </ReasonDialog>
  )
}

/** The conversations of the area begin to stand there too, or stand in the Runtime alone again. */
export function KeepTalks({ area, known, toCard, service, offer, isOn }: OfService & { offer: Offer; isOn: boolean }) {
  const { t } = useTexts()
  const { client } = useConsole()
  const waits = useRef(false)
  const [isAgreed, setAgreed] = useState(false)
  const [isMissing, setMissing] = useState(false)
  const box = useRef<HTMLDivElement>(null)
  const focusOn = useFocusAfterDrawing()
  const name = visible(offer.talks?.title ?? service.title)
  const words = isOn ? 'memoryService.talks.on' : 'memoryService.talks.off'
  return (
    <ReasonDialog
      label={t(words)}
      confirmLook="main"
      title={t(`${words}.title`, { service: name })}
      confirm={t(isOn ? 'memoryService.talks.on.now' : 'memoryService.talks.off')}
      reasonLabel={t('changes.reason')}
      onOpen={() => {
        waits.current = false
        setAgreed(false)
        setMissing(false)
      }}
      isReady={() => {
        const lacks = isOn && !isAgreed
        setMissing(lacks)
        if (lacks) focusOn(() => box.current?.querySelector<HTMLElement>(WRONG))
        return !lacks
      }}
      send={async (reason) => {
        const { state } = await client('memory.service_talks', { params: { area: area.id, service: service.id }, body: { isOn, replaces: offer.change, reason } }, { timeoutMs: TRY_TAKES })
        waits.current = state === 'waits'
      }}
      failed={(failure) => <NotTaken failure={failure} />}
      refresh={() => void known.refresh()}
      at={known.at}
      said={() => (waits.current ? t('changes.said.waits') : t(`${words}.said`))}
      onDone={() => void known.refresh()}
      goesAway={toCard}
    >
      <div ref={box} className="space-y-4">
        <p className="text-label">{t(isOn ? 'memoryService.talks.what' : 'memoryService.talks.off.what', { service: name })}</p>
        {isOn && <p className="text-label text-secondary">{t('memoryService.talks.on.tried')}</p>}
        {isOn && (
          <Tick
            field="agreed"
            label={t('memoryService.talks.yes', { service: name })}
            error={isMissing ? t('memoryService.yes.missing') : null}
            isOn={isAgreed}
            set={(agreed) => {
              setAgreed(agreed)
              setMissing(false)
            }}
          />
        )}
      </div>
    </ReasonDialog>
  )
}

/** Whether the area has nothing to do with this service any more, except that it deletes. */
async function hasGone(client: Client, area: string, id: string): Promise<boolean> {
  const { service, others } = await client('memory.service', { params: { area } })
  return ![service, ...others].some((one) => one?.id === id && one.state !== 'leaving')
}

/**
 * Agents read from the database of the Runtime again, or go on with the service of before (`isStop`: the move ends in the middle). With several, all of
 * them are left, the one that the entries still go to first: so nothing new begins on the way.
 */
export function BringBack({ area, known, toCard, now: { offers }, services, stays = null }: OfNow & { services: readonly Kept[]; /** The service that agents go on with. */ stays?: Kept | null }) {
  const { t } = useTexts()
  const { client } = useConsole()
  const waits = useRef(false)
  const isStop = services.length === 1 && services[0]!.state === 'moving'
  const name = services.map(({ title }) => visible(title)).join(', ')
  const words = isStop ? 'memoryService.stop' : services.length > 1 ? 'memoryService.allBack' : 'memoryService.back'
  return (
    <ReasonDialog
      label={t(words)}
      confirmLook="main"
      title={t(`${words}.title`, { service: name })}
      confirm={t(words)}
      leave={t(isStop ? 'memoryService.stop.leave' : 'memoryService.back.leave')}
      reasonLabel={t('changes.reason')}
      onOpen={() => (waits.current = false)}
      send={async (reason) => {
        for (const { id } of [...services].sort((one) => (one.state === 'moving' ? -1 : 1))) {
          const body = { to: 0, replaces: offers.find((one) => one.id === id)?.change ?? null, reason, ...(!isStop && { knows: ['has_moved'] }) }
          try {
            const { state } = await client('settings.back', { params: { area: area.id, name: `memoryServices.${id}` }, body })
            waits.current ||= state === 'waits'
          } catch (error) {
            // everything had moved a moment ago, and with that the one of before has gone by itself
            if (services.length === 1 || !(await hasGone(client, area.id, id))) throw error
          }
        }
      }}
      failed={(failure) => (isStop && failure.error?.reason === 'to_confirm' ? <Notice kind="bad">{t('memoryService.stop.late', { service: name })}</Notice> : <Refused failure={failure} />)}
      refresh={() => void known.refresh()}
      at={known.at}
      said={() => (waits.current ? t('changes.said.waits') : stays ? t('memoryService.stop.said', { service: visible(stays.title) }) : t('memoryService.back.said'))}
      onDone={() => void known.refresh()}
      goesAway={toCard}
    >
      <p className="text-label wrap-anywhere">{stays ? t('memoryService.stop.what', { service: name, stays: visible(stays.title) }) : t('memoryService.back.what', { service: name })}</p>
    </ReasonDialog>
  )
}

export function GiveUp({ area, known, toCard, service }: OfService): ReactNode {
  const { t } = useTexts()
  const { client } = useConsole()
  const name = visible(service.title)
  return (
    <ReasonDialog
      label={t('memoryService.giveUp')}
      confirmLook="danger"
      title={t('memoryService.giveUp.title', { service: name })}
      confirm={t('memoryService.giveUp')}
      reasonLabel={t('changes.reason')}
      send={(reason) =>
        client('memory.give_up_service', { params: { area: area.id }, body: { service: service.id, reason } }).catch((error: unknown) => {
          // the service has deleted everything after all, or somebody else was faster: that is what was wanted
          if (error instanceof ApiError && error.reason === 'not_leaving') return
          throw error
        })
      }
      failed={(failure) => <Refused failure={failure} />}
      refresh={() => void known.refresh()}
      at={known.at}
      said={() => t('memoryService.giveUp.said')}
      onDone={() => void known.refresh()}
      goesAway={toCard}
    >
      <p className="text-label">{t('memoryService.giveUp.what')}</p>
      {service.talks && <p className="text-label">{t('memoryService.giveUp.talks')}</p>}
    </ReasonDialog>
  )
}
