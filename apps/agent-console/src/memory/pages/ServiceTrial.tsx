/**
 * What came out when somebody has tried a memory service, and trying it again (REM-2). For a service of the company's own, the page shows what the
 * command `nexgile-agents check-memory` prints: whoever has built the service knows it from there.
 */
import { type MemoryCheckId, MEMORY_CHECKS, memoryCheckLines, type MemoryCheckLine } from '@nexgile/agent-spec/memory-service'
import { useId, useRef, useState } from 'react'
import type { TextKey } from '../../i18n/index.ts'
import { isBlocked, useSend } from '../../inbox/use-send.ts'
import { type AreaOfMe, maySee } from '../../pages/index.ts'
import { type Shown, useConsole, useTexts } from '../../state/console.tsx'
import { Button } from '../../ui/Button.tsx'
import { CopyText } from '../../ui/CopyText.tsx'
import { ErrorNotice } from '../../ui/ErrorNotice.tsx'
import { NoAnswer } from '../../ui/NoAnswer.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { visible } from '../../ui/outside.ts'
import { ReasonDialog } from '../../ui/ReasonDialog.tsx'
import { momentIn } from '../../ui/time.ts'
import { Said } from '../../ui/Voice.tsx'
import { useSaw } from '../../ui/use-saw.ts'
import { Refused } from '../../settings/pages/Refused.tsx'
import { type Call, callsNow, type Kept, type Offer, PROBLEMS, servicesOf, TRY_TAKES, type WhereKept } from '../service.ts'
import { CARD } from './AroundMemory.tsx'

type Tried = NonNullable<Kept['tried']>
const commandFor = (address: string): string => `nexgile-agents check-memory ${address}`

/** As the command prints it: it speaks English in every language of the page. `address`: null for the tools of a server, which the command does not try. */
export function CheckOutput({ address, lines }: { address: string | null; lines: readonly { id: string; is: MemoryCheckLine['is']; problem: string | null }[] }) {
  const { t } = useTexts()
  // a later Runtime can look at more than this page knows
  const known = lines.filter((line): line is MemoryCheckLine => Object.hasOwn(MEMORY_CHECKS, line.id))
  return (
    <div role="group" aria-label={t('memoryService.own.output')} lang="en" className="rounded-md border bg-fill-selected px-3 py-2 font-mono text-mono-ui [font-variant-ligatures:none]">
      {address !== null && <p className="mb-1 wrap-anywhere">$ {commandFor(visible(address))}</p>}
      <dl className="space-y-1 sm:grid sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] sm:gap-x-4 sm:gap-y-1 sm:space-y-0">
        {memoryCheckLines(known).map(({ what, is, says }) => (
          <div key={what} className="sm:contents">
            <dt className="wrap-anywhere">{what}</dt>
            <dd className={`ps-4 wrap-anywhere sm:ps-0 ${is === 'wrong' ? 'font-medium text-destructive' : is === 'ok' ? '' : 'text-secondary'}`}>{visible(says)}</dd>
          </div>
        ))}
      </dl>
    </div>
  )
}

/** What of a check an answer names (`check.<what>` with a word). Everything that it does not name is right. */
export const linesIn = (fields: ReadonlyArray<{ field: string; message: string; code?: string }>): MemoryCheckLine[] =>
  (Object.keys(MEMORY_CHECKS) as MemoryCheckId[]).map((id) => {
    const found = fields.find(({ field }) => field === `check.${id}`)
    return { id, is: found ? ((found.code ?? 'wrong') as MemoryCheckLine['is']) : 'ok', problem: found?.message ?? null }
  })

/** Calls that a service does not have, with what the Runtime does in their place. */
export function WithoutCalls({ calls }: { calls: readonly Call[] }) {
  const { t } = useTexts()
  return (
    <ul className="list-disc space-y-1 ps-5">
      {calls.map((call) => (
        <li key={call}>
          <code className="font-mono text-mono-ui">{call}</code>: {t(`memoryService.without.${call}`)}
        </li>
      ))}
    </ul>
  )
}

/** When it was tried the last time and what came out, with the button that does it again. */
export function LastTrial({ area, known, service, timeZone }: { area: AreaOfMe; known: Shown<WhereKept>; service: Kept; timeZone: string }) {
  const { t, language } = useTexts()
  const { client } = useConsole()
  const { state, send } = useSend(known.refresh)
  const [said, setSaid] = useState<{ text: TextKey } | null>(null)
  const [before, setBefore] = useState<string | null>(null)
  const { tried } = service
  // the answer got lost, and the page has heard since that somebody has tried it
  const hasCome = state.kind === 'unsure' && tried !== null && tried.at !== before
  const now = hasCome ? { text: wordsFor(tried) } : said
  const mayTry = maySee({ needs: 'memory.try_service' }, area.roles) && !service.isBroken && service.state !== 'leaving'
  const tryIt = (): void => {
    setSaid(null)
    setBefore(tried?.at ?? null)
    void send(
      () => client('memory.try_service', { params: { area: area.id, service: service.id }, body: {} }, { timeoutMs: TRY_TAKES }),
      async (trial) => {
        await known.refresh()
        setSaid({ text: wordsFor(trial) })
      },
    )
  }
  return (
    <div className="space-y-2 text-label">
      {tried && <WhatCameOut tried={tried} at={momentIn(language, Date.parse(tried.at), timeZone)} />}
      {mayTry && (
        <div className="flex flex-wrap items-center gap-3">
          <Button disabled={isBlocked(state, known.at)} onClick={tryIt}>
            {t(state.kind === 'sends' ? 'memoryService.tryAgain.now' : 'memoryService.tryAgain')}
          </Button>
          <Said when={hasCome ? tried.at : said} className="text-label">
            {now && t(now.text)}
          </Said>
        </div>
      )}
      <div role="alert" className="empty:hidden">
        {state.kind === 'unsure' && !hasCome && <NoAnswer text="changes.unsure" at={known.at} lost={state} />}
      </div>
      {state.kind === 'error' && <ErrorNotice error={state.error} />}
    </div>
  )
}
const wordsFor = ({ problem }: Pick<Tried, 'problem'>): TextKey => (problem === null ? 'memoryService.tryAgain.well' : 'memoryService.tryAgain.bad')

function WhatCameOut({ tried: { problem, message, lines, slowestMs }, at }: { tried: Tried; at: string }) {
  const { t, language } = useTexts()
  if (problem === null) {
    return (
      <p>
        {t('memoryService.tried', { at })} {slowestMs !== null && t('memoryService.tried.slowest', { ms: slowestMs.toLocaleString(language) })}
      </p>
    )
  }
  return (
    <Notice kind="bad" title={t('memoryService.tried.wrong', { at })}>
      <p>{t(PROBLEMS[problem] ?? 'memoryService.problem.refused')}</p>
      {/* the lines say it better, where there are some; the Runtime says this, and it speaks English */}
      {lines === null && message !== null && (
        <p lang="en" className="mt-1 wrap-anywhere text-secondary">
          {visible(message)}
        </p>
      )}
    </Notice>
  )
}

/** Beside a service of the company's own: how somebody tries it from outside, and what came out here. */
export function OwnService({ area, known, now, offer }: { area: AreaOfMe; known: Shown<WhereKept>; now: WhereKept; offer: Offer }) {
  const { t } = useTexts()
  const id = useId()
  const service = servicesOf(now).find((one) => one.id === offer.id && one.state !== 'leaving' && !one.isBroken)
  const mayChange = maySee({ needs: 'memory.connect_service' }, area.roles) && now.canChange && now.waits === null
  const calls = service && callsNow(service)
  return (
    <section aria-labelledby={id} className={`${CARD} space-y-3`}>
      <h2 id={id} tabIndex={-1} className="text-label-lg font-semibold">
        {t('memoryService.own.title')}
      </h2>
      {service?.tried ? (
        <>
          {service.tried.lines && <CheckOutput address={service.address ?? ''} lines={service.tried.lines} />}
          <LastTrial area={area} known={known} service={service} timeZone={now.timeZone} />
          {calls && mayChange && <ChangeCalls area={area} known={known} service={service} change={offer.change} calls={calls} toCard={() => document.getElementById(id)} />}
        </>
      ) : (
        <>
          <p className="text-label">{t('memoryService.own.what')}</p>
          <p className="text-label">{t('memoryService.own.before')}</p>
          <CopyText text={commandFor(service?.address ?? offer.addressExample)} name={t('memoryService.own.command')} label={t('memoryService.own.copy')} copied="memoryService.own.copied" notCopied="memoryService.own.notCopied" isGrey />
          {service && <LastTrial area={area} known={known} service={service} timeZone={now.timeZone} />}
        </>
      )}
    </section>
  )
}

/** The service has more or fewer of the calls than when it was connected, and somebody says that this holds now. */
function ChangeCalls({ area, known, service, change, calls, toCard }: { area: AreaOfMe; known: Shown<WhereKept>; service: Kept; change: number | null; calls: readonly Call[]; toCard(): HTMLElement | null }) {
  const { t } = useTexts()
  const { client } = useConsole()
  const waits = useRef(false)
  const saw = useSaw(change)
  return (
    <ReasonDialog
      label={t('memoryService.calls')}
      confirmLook="main"
      title={t('memoryService.calls.title')}
      confirm={t('memoryService.calls.now')}
      reasonLabel={t('changes.reason')}
      onOpen={() => {
        saw.open()
        waits.current = false
      }}
      send={async (reason) => {
        const { state } = await saw.send((replaces) => client('memory.connect_service', { params: { area: area.id, service: service.id }, body: { ...(service.address !== null && { address: service.address }), without: [...calls], textsLeaveTheNetwork: true, replaces, reason } }, { timeoutMs: TRY_TAKES }))
        waits.current = state === 'waits'
      }}
      failed={(failure) => <Refused failure={failure} />}
      refresh={() => void known.refresh()}
      at={known.at}
      said={() => t(waits.current ? 'changes.said.waits' : 'memoryService.calls.said')}
      onDone={() => void known.refresh()}
      goesAway={toCard}
    >
      <div className="space-y-2 text-label">
        {calls.length === 0 ? (
          <p>{t('memoryService.calls.all')}</p>
        ) : (
          <>
            <p>{t('memoryService.calls.without')}</p>
            <WithoutCalls calls={calls} />
          </>
        )}
      </div>
    </ReasonDialog>
  )
}
