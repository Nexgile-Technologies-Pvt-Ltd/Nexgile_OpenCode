/** Beside an MCP server as the memory of the area (REM-2, #2166): which of its tools does what, what the check says, and joining them in another way. */
import { useId, useRef, useState } from 'react'
import { type AreaOfMe, maySee } from '../../pages/index.ts'
import { type Shown, useConsole, useTexts } from '../../state/console.tsx'
import { visible } from '../../ui/outside.ts'
import { ReasonDialog } from '../../ui/ReasonDialog.tsx'
import { useFocusAfterDrawing } from '../../ui/use-focus.ts'
import { useSaw } from '../../ui/use-saw.ts'
import { type Join, JOIN_CALLS, type JoinCall } from '../join.ts'
import { type Kept, type Offer, servicesOf, TRY_TAKES, type WhereKept } from '../service.ts'
import { CARD } from './AroundMemory.tsx'
import { checked, type JoinForm, JoinTools, withAnswer } from './JoinTools.tsx'
import { NotTaken, WRONG } from './ServiceDialogs.tsx'
import { CheckOutput, LastTrial } from './ServiceTrial.tsx'

export function ServerTools({ area, known, now, offer }: { area: AreaOfMe; known: Shown<WhereKept>; now: WhereKept; offer: Offer }) {
  const { t } = useTexts()
  const id = useId()
  const service = servicesOf(now).find((one) => one.id === offer.id && one.state !== 'leaving' && !one.isBroken)
  const mayChange = maySee({ needs: 'memory.connect_service' }, area.roles) && now.canChange && now.waits === null
  return (
    <section aria-labelledby={id} className={`${CARD} space-y-3`}>
      <h2 id={id} tabIndex={-1} className="text-label-lg font-semibold">
        {t('memoryService.server.title')}
      </h2>
      {service?.join ? (
        <>
          <Joined join={service.join} />
          {service.tried?.lines && <CheckOutput address={null} lines={service.tried.lines} />}
          {service.key !== 'missing' && <LastTrial area={area} known={known} service={service} timeZone={now.timeZone} />}
          {mayChange && service.key !== 'missing' && <JoinAgain area={area} known={known} service={service} join={service.join} change={offer.change} toCard={() => document.getElementById(id)} />}
        </>
      ) : (
        <>
          <p className="text-label">{t('memoryService.server.what')}</p>
          <p className="text-label">{t('memoryService.server.place')}</p>
        </>
      )}
    </section>
  )
}

function Joined({ join }: { join: Join }) {
  const { t } = useTexts()
  return (
    <dl className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)] gap-x-4 gap-y-1 text-label">
      {JOIN_CALLS.map((call) => {
        const tool = join[call as JoinCall]?.tool
        return (
          <div key={call} className="contents">
            <dt className="wrap-anywhere">{t(`memoryService.join.call.${call}`)}</dt>
            <dd className={`wrap-anywhere ${tool === undefined ? 'text-secondary' : 'font-mono text-mono-ui'}`}>{tool === undefined ? t('memoryService.join.byRuntime') : visible(tool)}</dd>
          </div>
        )
      })}
    </dl>
  )
}

/** The server has other tools now, or somebody joins them better. Its address and its key stay as they are. */
function JoinAgain({ area, known, service, join, change, toCard }: { area: AreaOfMe; known: Shown<WhereKept>; service: Kept; join: Join; change: number | null; toCard(): HTMLElement | null }) {
  const { t } = useTexts()
  const { client } = useConsole()
  const box = useRef<HTMLDivElement>(null)
  const focusOn = useFocusAfterDrawing()
  const [joined, setJoined] = useState<JoinForm | null>(null)
  const [isMissing, setMissing] = useState(false)
  const waits = useRef(false)
  const saw = useSaw(change)
  const at = { address: service.address!, ...(Object.keys(service.place).length > 0 && { place: { ...service.place } as Record<string, string> }) }
  return (
    <ReasonDialog
      label={t('memoryService.join.again')}
      confirmLook="main"
      title={t('memoryService.join.again.title')}
      confirm={t('memoryService.calls.now')}
      reasonLabel={t('changes.reason')}
      isForm
      onOpen={() => {
        saw.open()
        setJoined(null)
        setMissing(false)
        waits.current = false
      }}
      isReady={() => {
        setMissing(joined === null)
        const now = joined && checked(joined, t)
        if (now && 'form' in now) setJoined(now.form)
        const isReady = now !== null && 'join' in now
        if (!isReady) focusOn(() => box.current?.querySelector<HTMLElement>(WRONG))
        return isReady
      }}
      send={async (reason) => {
        const now = checked(joined!, t)
        if (!('join' in now)) return
        const { state } = await saw.send((replaces) => client('memory.connect_service', { params: { area: area.id, service: service.id }, body: { ...at, join: now.join, textsLeaveTheNetwork: true, replaces, reason } }, { timeoutMs: TRY_TAKES })).catch((error: unknown) => {
          setJoined(withAnswer(joined!, error))
          throw error
        })
        waits.current = state === 'waits'
      }}
      failed={(failure) => <NotTaken failure={failure} address={null} />}
      refresh={() => void known.refresh()}
      at={known.at}
      said={() => t(waits.current ? 'changes.said.waits' : 'memoryService.join.again.said')}
      onDone={() => void known.refresh()}
      goesAway={toCard}
    >
      <div ref={box} className="space-y-4">
        <p className="text-label">{t('memoryService.join.again.what')}</p>
        <JoinTools
          form={joined}
          set={(form) => {
            setJoined(form)
            setMissing(false)
          }}
          look={() => client('memory.service_tools', { params: { area: area.id, service: service.id }, body: at }, { timeoutMs: TRY_TAKES })}
          known={join}
          failed={(failure) => <NotTaken failure={failure} />}
          error={isMissing ? t('memoryService.lookFirst') : null}
        />
      </div>
    </ReasonDialog>
  )
}
