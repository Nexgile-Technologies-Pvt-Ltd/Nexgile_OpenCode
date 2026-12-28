/** What an administrator does with a memory service of another company: connects one, gives its key, brings the memory back, and gives up waiting for it. */
import { type ReactNode, useRef, useState } from 'react'
import { ApiError } from '../../api/client.ts'
import type { TextKey } from '../../i18n/index.ts'
import { Refused } from '../../settings/pages/Refused.tsx'
import { type Shown, useConsole, useTexts } from '../../state/console.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { visible } from '../../ui/outside.ts'
import { Field } from '../../ui/PageField.tsx'
import { type Failure, ReasonDialog } from '../../ui/ReasonDialog.tsx'
import { Segments } from '../../ui/Segments.tsx'
import { Tick } from '../../ui/Tick.tsx'
import { useFocusAfterDrawing } from '../../ui/use-focus.ts'
import { type DraftField, draftFor, type Kept, KEY_WAYS, keyOf, missingIn, type Offer, PROBLEMS, type ServiceDraft, TRY_TAKES, type WhereKept } from '../service.ts'

export interface ServiceDialogProps {
  area: string
  known: Shown<WhereKept>
  /** Where the focus goes when the button is not there any more. */
  toCard(): HTMLElement | null
}
type OfNow = ServiceDialogProps & { now: WhereKept }
type OfService = ServiceDialogProps & { service: Kept }

const NOTHING_WRONG: ReadonlyMap<DraftField, TextKey> = new Map()
/** The first one that is wrong. */
const WRONG = '[aria-invalid="true"]:is(input, select)'

/** Why a service or its key was not taken. `isTrial`: nothing of the area has left, because the Runtime tried it with a made-up entry only. */
function NotTaken({ failure, isTrial = false }: { failure: Failure; isTrial?: boolean }) {
  const { t } = useTexts()
  const { error } = failure
  const words = error?.reason ? PROBLEMS[error.reason] : undefined
  if (!error || !words) return <Refused failure={failure} />
  return (
    <Notice kind="bad" title={t(words)}>
      {error.fields.map(({ message }) => (
        // the Runtime says what the service has answered, and it speaks English
        <p key={message} lang="en" className="mt-1 wrap-anywhere">
          {visible(message)}
        </p>
      ))}
      {isTrial && <p className="mt-1">{t('memoryService.problem.nothing')}</p>}
    </Notice>
  )
}

export function ConnectService({ area, known, toCard, now: { offers, entries } }: OfNow) {
  const { t } = useTexts()
  const { client } = useConsole()
  const box = useRef<HTMLDivElement>(null)
  const focusOn = useFocusAfterDrawing()
  const [draft, setDraft] = useState<ServiceDraft>(() => draftFor(offers[0]!))
  const [wrong, setWrong] = useState(NOTHING_WRONG)
  const waits = useRef(false)
  const offer: Offer = offers.find(({ id }) => id === draft.service) ?? offers[0]!
  const title = visible(offer.title)
  const set = (next: Partial<ServiceDraft>, healed: DraftField): void => {
    setDraft({ ...draft, ...next })
    setWrong(new Map([...wrong].filter(([field]) => field !== healed)))
  }
  const say = (field: DraftField): string | null => {
    const key = wrong.get(field)
    return key ? t(key) : null
  }
  const isReady = (): boolean => {
    const missing = missingIn(draft)
    setWrong(missing)
    if (missing.size > 0) focusOn(() => box.current?.querySelector<HTMLElement>(WRONG))
    return missing.size === 0
  }
  const own = draft.keys[draft.way]
  const setKey = (text: string): void => set({ keys: { ...draft.keys, [draft.way]: text } }, 'key')
  return (
    <ReasonDialog
      label={t('memoryService.connect')}
      confirmLook="main"
      title={t('memoryService.connect.title')}
      confirm={t('memoryService.connect.now')}
      reasonLabel={t('changes.reason')}
      isForm
      onOpen={() => {
        // what somebody has filled in before stays, except the key and the yes
        setDraft({ ...draft, keys: { ...draft.keys, value: '' }, isAgreed: false })
        setWrong(NOTHING_WRONG)
        waits.current = false
      }}
      onClose={() => setDraft((last) => ({ ...last, keys: { ...last.keys, value: '' } }))}
      isReady={isReady}
      send={async (reason) => {
        const body = { address: draft.address.trim(), key: keyOf(draft), textsLeaveTheNetwork: true as const, replaces: offer.change, reason }
        const { state } = await client('memory.connect_service', { params: { area, service: offer.id }, body }, { timeoutMs: TRY_TAKES })
        waits.current = state === 'waits'
      }}
      failed={(failure) => <NotTaken failure={failure} isTrial />}
      refresh={() => void known.refresh()}
      at={known.at}
      said={() => t(waits.current ? 'changes.said.waits' : 'memoryService.connect.said')}
      onDone={() => void known.refresh()}
      goesAway={toCard}
    >
      <div ref={box} className="space-y-4">
        <p className="text-label">{t('memoryService.connect.what', { count: entries })}</p>
        <p className="text-label text-secondary">{t('memoryService.connect.tried')}</p>
        {offers.length > 1 ? (
          <Field field="service" label={t('memoryService.which')} error={null}>
            {(shared) => (
              <select {...shared} value={offer.id} onChange={(event) => setDraft({ ...draftFor(offers.find(({ id }) => id === event.target.value)!), way: draft.way })}>
                {offers.map((one) => (
                  <option key={one.id} value={one.id}>
                    {visible(one.title)}
                  </option>
                ))}
              </select>
            )}
          </Field>
        ) : (
          <p className="text-label font-medium wrap-anywhere">
            {t('memoryService.which')}: {title}
          </p>
        )}
        <Field field="address" label={t('memoryService.address')} hint={t('memoryService.address.hint')} error={say('address')}>
          {(shared) => <input {...shared} value={draft.address} maxLength={2000} inputMode="url" aria-required spellCheck={false} autoComplete="off" autoCapitalize="none" dir="ltr" onChange={(event) => set({ address: event.target.value }, 'address')} />}
        </Field>
        <div className="space-y-2">
          <p aria-hidden className="text-label font-medium">
            {t('memoryService.keyWay')}
          </p>
          <Segments label={t('memoryService.keyWay')} field="keyWay" options={KEY_WAYS.map((way) => ({ id: way, name: t(`memoryService.keyWay.${way}`) }))} chosen={draft.way} onChoose={(way) => set({ way, keys: { ...draft.keys, value: '' } }, 'key')} />
        </div>
        {draft.way === 'value' ? (
          <KeyField value={own} set={setKey} error={say('key')} keyAt={offer.keyAt} />
        ) : (
          <Field key={draft.way} field="key" label={t('memoryService.place')} hint={t(draft.way === 'vault' ? 'memoryService.place.vault' : 'memoryService.place.name')} error={say('key')}>
            {(shared) => <input {...shared} value={own} maxLength={1000} aria-required spellCheck={false} autoComplete="off" autoCapitalize="none" dir="ltr" onChange={(event) => setKey(event.target.value)} />}
          </Field>
        )}
        <Tick field="agreed" label={t('memoryService.yes', { service: title })} error={say('agreed')} isOn={draft.isAgreed} set={(isAgreed) => set({ isAgreed }, 'agreed')} />
      </div>
    </ReasonDialog>
  )
}

function KeyField({ value, set, error, keyAt }: { value: string; set(text: string): void; error: string | null; keyAt: string | null }) {
  const { t } = useTexts()
  return (
    <div>
      <Field field="key" label={t('memoryService.key')} hint={t('memoryService.key.hint')} error={error}>
        {(shared) => <input {...shared} type="password" autoComplete="new-password" spellCheck={false} maxLength={20_000} aria-required value={value} onChange={(event) => set(event.target.value)} />}
      </Field>
      {keyAt !== null && (
        <a href={keyAt} target="_blank" rel="noopener noreferrer" className="mt-1 inline-flex min-h-6 items-center text-label underline underline-offset-2 pointer-coarse:min-h-11">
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
  const isFirst = service.key === 'missing'
  const name = visible(service.title)
  return (
    <ReasonDialog
      label={t(isFirst ? 'memoryService.giveKey' : 'memoryService.giveKey.other')}
      confirmLook="main"
      title={t(isFirst ? 'memoryService.giveKey.title.first' : 'memoryService.giveKey.title', { service: name })}
      confirm={t('memoryService.giveKey.now')}
      reasonLabel={null}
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
      send={() => client('memory.give_service_key', { params: { area }, body: { value: value.trim() } }, { timeoutMs: TRY_TAKES })}
      failed={(failure) => <NotTaken failure={failure} />}
      refresh={() => void known.refresh()}
      at={known.at}
      hasArrived={() => service.keyGivenAt !== null && service.keyGivenAt !== before.current}
      said={() => t('memoryService.giveKey.said')}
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
          keyAt={offers.find(({ id }) => id === service.id)?.keyAt ?? null}
        />
      </div>
    </ReasonDialog>
  )
}

export function BringBack({ area, known, toCard, now: { offers }, service }: OfNow & OfService) {
  const { t } = useTexts()
  const { client } = useConsole()
  const waits = useRef(false)
  const name = visible(service.title)
  return (
    <ReasonDialog
      label={t('memoryService.back')}
      confirmLook="main"
      title={t('memoryService.back.title')}
      confirm={t('memoryService.back')}
      leave={t('memoryService.back.leave')}
      reasonLabel={t('changes.reason')}
      onOpen={() => (waits.current = false)}
      send={async (reason) => {
        const { state } = await client('settings.back', { params: { area, name: `memoryServices.${service.id}` }, body: { to: 0, replaces: offers.find(({ id }) => id === service.id)?.change ?? null, reason } })
        waits.current = state === 'waits'
      }}
      failed={(failure) => <Refused failure={failure} />}
      refresh={() => void known.refresh()}
      at={known.at}
      said={() => t(waits.current ? 'changes.said.waits' : 'memoryService.back.said')}
      onDone={() => void known.refresh()}
      goesAway={toCard}
    >
      <p className="text-label wrap-anywhere">{t('memoryService.back.what', { service: name })}</p>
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
        client('memory.give_up_service', { params: { area }, body: { reason } }).catch((error: unknown) => {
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
    </ReasonDialog>
  )
}
