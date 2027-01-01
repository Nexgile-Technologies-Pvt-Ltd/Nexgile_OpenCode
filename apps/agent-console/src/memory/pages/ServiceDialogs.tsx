/** What an administrator does with a memory service that is connected: gives its key, stops a move, brings the memory back, and gives up waiting for it. For a new one, see ConnectService.tsx. */
import { type ReactNode, useRef, useState } from 'react'
import { ApiError, type Client } from '../../api/client.ts'
import type { AreaOfMe } from '../../pages/index.ts'
import { Refused } from '../../settings/pages/Refused.tsx'
import { type Shown, useConsole, useTexts } from '../../state/console.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { visible } from '../../ui/outside.ts'
import { Field } from '../../ui/PageField.tsx'
import { type Failure, ReasonDialog } from '../../ui/ReasonDialog.tsx'
import { Tick } from '../../ui/Tick.tsx'
import { useFocusAfterDrawing } from '../../ui/use-focus.ts'
import { useSaw } from '../../ui/use-saw.ts'
import { type Kept, type Offer, PROBLEMS, TRY_TAKES, type WhereKept } from '../service.ts'
import { CheckOutput, linesIn } from './ServiceTrial.tsx'

export interface ServiceDialogProps {
  area: AreaOfMe
  known: Shown<WhereKept>
  /** Where the focus goes when the button is not there any more. */
  toCard(): HTMLElement | null
}
export type OfNow = ServiceDialogProps & { now: WhereKept }
type OfService = ServiceDialogProps & { service: Kept }

/** The first one that is wrong. */
export const WRONG = ':is([aria-invalid="true"]:is(input, select), [data-wrong])'

/** Why a service or its key was not taken. `isTrial`: nothing of the area has left, because the Runtime tried it with a made-up entry only. */
export function NotTaken({ failure, isTrial = false, address }: { failure: Failure; isTrial?: boolean; /** Null: of tools, which no command tries from outside. */ address?: string | null }) {
  const { t } = useTexts()
  const { error } = failure
  const words = error?.reason ? PROBLEMS[error.reason] : undefined
  if (isTrial && error?.reason === 'behind') return <Notice kind="bad">{t('memoryService.connect.behind')}</Notice>
  if (!error || !words) return <Refused failure={failure} />
  const hasLines = error.reason === 'wrong' && address !== undefined && error.fields.some(({ field }) => field.startsWith('check.'))
  return (
    <Notice kind="bad" title={t(words)}>
      {hasLines && <CheckOutput address={address} lines={linesIn(error.fields)} />}
      {/* what a service lacks stands in the form, in the language of the page */}
      {!hasLines && error.reason !== 'lacks' && error.fields.map(({ message }) => (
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

export function KeyField({ value, set, error, offer }: { value: string; set(text: string): void; error: string | null; offer: Pick<Offer, 'keyAt' | 'keyForm'> | undefined }) {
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
  const saw = useSaw(offer.change)
  return (
    <ReasonDialog
      label={t(words)}
      confirmLook="main"
      title={t(`${words}.title`, { service: name })}
      confirm={t(isOn ? 'memoryService.talks.on.now' : 'memoryService.talks.off')}
      reasonLabel={t('changes.reason')}
      onOpen={() => {
        saw.open()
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
        const { state } = await saw.send((replaces) => client('memory.service_talks', { params: { area: area.id, service: service.id }, body: { isOn, replaces, reason } }, { timeoutMs: TRY_TAKES }))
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
  const saw = useSaw(offers)
  const words = isStop ? 'memoryService.stop' : services.length > 1 ? 'memoryService.allBack' : 'memoryService.back'
  return (
    <ReasonDialog
      label={t(words)}
      confirmLook="main"
      title={t(`${words}.title`, { service: name })}
      confirm={t(words)}
      leave={t(isStop ? 'memoryService.stop.leave' : 'memoryService.back.leave')}
      reasonLabel={t('changes.reason')}
      onOpen={() => {
        saw.open()
        waits.current = false
      }}
      send={async (reason) => {
        for (const { id } of [...services].sort((one) => (one.state === 'moving' ? -1 : 1))) {
          const knows = !isStop && { knows: ['has_moved'] }
          try {
            const { state } = await saw.send((seen) => client('settings.back', { params: { area: area.id, name: `memoryServices.${id}` }, body: { to: 0, replaces: seen.find((one) => one.id === id)?.change ?? null, reason, ...knows } }))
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
