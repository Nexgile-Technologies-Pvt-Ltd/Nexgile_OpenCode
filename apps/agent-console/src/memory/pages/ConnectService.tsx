/**
 * An administrator connects a memory service: where it is, how the Runtime signs in, for an MCP server its tools, and the yes. The Runtime tries it before anything is saved. It is
 * a file of its own because only the page "Where memories lie" needs it, and not the card on the page Memory.
 */
import { useRef, useState } from 'react'
import { ApiError } from '../../api/client.ts'
import type { TextKey } from '../../i18n/index.ts'
import { SHARED_CHOICE } from '../../secrets/shared.ts'
import { OpenPage } from '../../shell/OpenPage.tsx'
import { useConsole, useTexts } from '../../state/console.tsx'
import { visible } from '../../ui/outside.ts'
import { Field } from '../../ui/PageField.tsx'
import { ReasonDialog } from '../../ui/ReasonDialog.tsx'
import { Segments } from '../../ui/Segments.tsx'
import { Tick } from '../../ui/Tick.tsx'
import { useFocusAfterDrawing } from '../../ui/use-focus.ts'
import { useSaw } from '../../ui/use-saw.ts'
import { type Call, type DraftField, draftFor, fieldsOf, isOptional, KEY_WAYS, missingIn, needsAddress, type Offer, type ServiceDraft, type SignInWay, titleOf, TRY_TAKES, usedOf, whereOf } from '../service.ts'
import { checked, type JoinForm, JoinTools, withAnswer } from './JoinTools.tsx'
import { KeyField, NotTaken, type OfNow, WRONG } from './ServiceDialogs.tsx'
import { linesIn, WithoutCalls } from './ServiceTrial.tsx'

/** Whoever waits longer than that for a new entry is told so. */
const SLOW_MS = 5_000
const NOTHING_WRONG: ReadonlyMap<DraftField, TextKey> = new Map()

export function ConnectService({ area, known, toCard, now, offer }: OfNow & { offer: Offer }) {
  const { t } = useTexts()
  const { client } = useConsole()
  const box = useRef<HTMLDivElement>(null)
  const focusOn = useFocusAfterDrawing()
  const [draft, setDraft] = useState<ServiceDraft>(() => draftFor(offer))
  const [wrong, setWrong] = useState(NOTHING_WRONG)
  const [joined, setJoined] = useState<JoinForm | null>(null)
  const done = useRef<{ waits: boolean; isSlow: boolean }>({ waits: false, isSlow: false })
  const named = titleOf(offer)
  const title = 'key' in named ? t(named.key) : visible(named.title)
  const isOwn = offer.id === 'own'
  const from = usedOf(now)
  /** That one deletes everything then, so it has to be the one that the person has read of. */
  const saw = useSaw({ replaces: offer.change, instead: from?.id ?? null })
  const set = (next: Partial<ServiceDraft>, ...healed: DraftField[]): void => {
    setDraft({ ...draft, ...next })
    setWrong(new Map([...wrong].filter(([field]) => !healed.includes(field))))
  }
  const say = (field: DraftField): string | null => {
    const key = wrong.get(field)
    return key ? t(key) : null
  }
  const isReady = (): boolean => {
    const missing = missingIn(offer, draft, joined !== null)
    setWrong(missing)
    const join = joined && checked(joined, t)
    if (join && 'form' in join) setJoined(join.form)
    const isMissing = missing.size > 0 || (join !== null && 'form' in join)
    if (isMissing) focusOn(() => box.current?.querySelector<HTMLElement>(WRONG))
    return !isMissing
  }
  /** Only what is needed to look at the tools of a server. */
  const look = () => {
    const missing = new Map([...missingIn(offer, draft, true)].filter(([field]) => field !== 'agreed'))
    setWrong(missing)
    if (missing.size > 0) {
      focusOn(() => box.current?.querySelector<HTMLElement>(WRONG))
      return null
    }
    const { address, place, key } = whereOf(offer, draft)
    return client('memory.service_tools', { params: { area: area.id, service: offer.id }, body: { address: address!, ...(place && { place }), ...(key && { key }) } }, { timeoutMs: TRY_TAKES })
  }
  const own = draft.keys[draft.way]
  const setKey = (text: string): void => set({ keys: { ...draft.keys, [draft.way]: text } }, 'key')
  const plain = { spellCheck: false, autoComplete: 'off', autoCapitalize: 'none', dir: 'ltr' } as const
  return (
    <ReasonDialog
      label={t('memoryService.connect')}
      named={`${t('memoryService.connect')}: ${title}`}
      confirmLook="main"
      title={offer.vendor === null ? t(isOwn ? 'memoryService.connect.title.own' : 'memoryService.connect.title.server') : t('memoryService.connect.title', { service: title })}
      confirm={t('memoryService.connect.now')}
      reasonLabel={t('changes.reason')}
      isForm
      onOpen={() => {
        saw.open()
        // what somebody has filled in before stays, except the key and the yes
        setDraft({ ...draft, keys: { ...draft.keys, value: '' }, lacks: [], doesWithout: false, isAgreed: false })
        setWrong(NOTHING_WRONG)
        done.current = { waits: false, isSlow: false }
      }}
      onClose={() => setDraft((last) => ({ ...last, keys: { ...last.keys, value: '' } }))}
      isReady={isReady}
      send={async (reason) => {
        const join = joined && checked(joined, t)
        const body = { ...whereOf(offer, draft), ...(join && 'join' in join && { join: join.join }), textsLeaveTheNetwork: true as const, reason }
        const { state, foundAfterMs } = await saw.send((seen) => client('memory.connect_service', { params: { area: area.id, service: offer.id }, body: { ...body, ...seen } }, { timeoutMs: TRY_TAKES })).catch((error: unknown) => {
          // the form asks about them then, and the words of the person stay
          if (joined) setJoined(withAnswer(joined, error))
          if (error instanceof ApiError && error.reason === 'lacks') setDraft((last) => ({ ...last, lacks: linesIn(error.fields).flatMap(({ id, is }) => (is === 'missing' && isCall(id) ? [id] : [])), doesWithout: false }))
          throw error
        })
        done.current = { waits: state === 'waits', isSlow: state === 'connected' && (foundAfterMs === null ? offer.promises.foundAfter !== null : foundAfterMs > SLOW_MS) }
      }}
      failed={(failure) => <NotTaken failure={failure} isTrial address={offer.joins ? null : draft.address.trim()} />}
      refresh={() => void known.refresh()}
      at={known.at}
      said={() => (done.current.waits ? t('changes.said.waits') : [t('memoryService.connect.said'), done.current.isSlow && t('memoryService.connect.slow')].filter(Boolean).join(' '))}
      onDone={() => void known.refresh()}
      goesAway={toCard}
    >
      <div ref={box} className="space-y-4">
        <p className="text-label">{t('memoryService.connect.what', { count: now.entries })}</p>
        {from && <p className="text-label">{t('memoryService.connect.from', { from: visible(from.title) })}</p>}
        {offer.vendor !== null && <p className="text-label text-secondary">{t('memoryService.connect.tried')}</p>}
        {needsAddress(offer) && (
          <Field field="address" label={t('memoryService.address')} hint={offer.vendor === null ? t(offer.joins ? 'memoryService.address.server' : 'memoryService.address.company', { example: offer.addressExample }) : offer.address === null ? t('memoryService.address.own', { example: offer.addressExample }) : t('memoryService.address.hint')} error={say('address')}>
            {(shared) => <input {...shared} {...plain} value={draft.address} maxLength={2000} inputMode="url" aria-required onChange={(event) => {
              set({ address: event.target.value, lacks: [], doesWithout: false }, 'address')
              // the tools of another server
              setJoined(null)
            }} />}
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
              <Field field={name} label={t(`memoryService.field.${name}`)} hint={t(name === 'header' ? 'memoryService.field.header.hint' : isOptional(field, draft.signIn) ? 'memoryService.field.optional' : 'memoryService.field.hint', { example })} error={say(name)}>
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
        {offer.joins && (
          <JoinTools
            key={draft.address}
            form={joined}
            set={(form) => {
              setJoined(form)
              // while the tools came, somebody can have pressed the button for the whole form
              setWrong((last) => new Map([...last].filter(([field]) => field !== 'join')))
            }}
            look={look}
            known={null}
            failed={(failure) => <NotTaken failure={failure} />}
            error={say('join')}
          />
        )}
        {draft.lacks.length > 0 && (
          <div className="space-y-2 rounded-lg border border-subtle px-3 py-2 text-label">
            <p className="font-medium">{t('memoryService.without')}</p>
            <WithoutCalls calls={draft.lacks} />
            <Tick field="without" label={t('memoryService.without.agree')} error={null} isOn={draft.doesWithout} set={(doesWithout) => set({ doesWithout })} />
          </div>
        )}
        <Tick field="agreed" label={offer.vendor === null ? t(isOwn ? 'memoryService.yes.own' : 'memoryService.yes.server') : t(draft.talks && offer.talks ? 'memoryService.yes.talks' : 'memoryService.yes', { service: title })} error={say('agreed')} isOn={draft.isAgreed} set={(isAgreed) => set({ isAgreed }, 'agreed')} />
      </div>
    </ReasonDialog>
  )
}

const isCall = (id: string): id is Call => id === 'find' || id === 'list' || id === 'forget'
