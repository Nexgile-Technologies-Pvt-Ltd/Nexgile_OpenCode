/**
 * The card that pairs a machine (MCH-9, docs/cloud/own-machines.md): the commands with a key that works once, and below them what came of it as soon as the
 * machine used it. The key lives in the page's memory only: whoever leaves the page makes another one.
 */
import { useId, useRef, useState, type KeyboardEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { Plug } from 'lucide-react'
import type { Machine, MachineKeyInfo } from '@nexgile/platform-client'
import { Notice, PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { serverNow } from '../../server-clock'
import { copyText } from '../../specs/components/copy-text'
import { SettingsCard } from '../components/SettingsCard'
import { hardwareText, isWithoutContainer, minutesLeft, PAIR_HINT_KEYS, PAIR_WAY_KEYS, PAIR_WAYS, pairCommands, type PairWay } from './machines-model'

/** A key as the platform told it, once. */
export interface MadeKey {
  key: string
  info: MachineKeyInfo
  /** The machine that is paired again. */
  again: { id: string; name: string } | null
}

/** The key stands out, as it is the part that is somebody's own. */
function Command({ line, secret }: { line: string; secret: string }) {
  const at = line.indexOf(secret)
  if (at < 0) return line
  return <>{line.slice(0, at)}<span className="text-[#e9c46a]">{secret}</span>{line.slice(at + secret.length)}</>
}

function CameOf({ machine }: { machine: Machine }) {
  const { t, i18n } = useTranslation()
  const isConnected = machine.awaySince === null
  const good = (text: string) => <p><span aria-hidden="true" className="text-[#6ee7b7]">✓</span> {text}</p>
  return (
    <div role="status" className="mt-1 flex flex-col gap-1" data-pair-came={machine.id}>
      {machine.facts && good(hardwareText(machine.facts, t, i18n.language || 'en'))}
      {good(t('web.settings.machines.pair.paired', { name: machine.name }))}
      {isConnected && good(t('web.settings.machines.pair.connected'))}
      <p className="text-[#8fa3a0]">{t(!isConnected ? 'web.settings.machines.pair.connecting' : machine.isReady ? 'web.settings.machines.pair.ready' : 'web.settings.machines.pair.fetching')}</p>
    </div>
  )
}

export function PairMachine({ made, origin, machine, newestVersion, busy, onAgain, onClose }: { made: MadeKey; origin: string; machine: Machine | null; newestVersion: string | null; busy: boolean; onAgain(): void; onClose(): void }) {
  const { t } = useTranslation()
  const id = useId()
  const [way, setWay] = useState<PairWay>('linux')
  const [copied, setCopied] = useState<boolean | null>(null)
  /** MCH-11: on Windows and macOS there is no container, so the commands come after a yes to that. */
  const [isAccepted, setIsAccepted] = useState(false)
  const tabs = useRef<Array<HTMLButtonElement | null>>([])
  const commands = pairCommands({ way, origin, key: made.key, newestVersion })
  const minutes = minutesLeft(made.info.expiresAt, serverNow())
  const isOver = !machine && minutes === 0
  const asksFirst = isWithoutContainer(way) && !isAccepted && !machine

  const pick = (next: PairWay) => {
    setWay(next)
    setCopied(null)
  }
  const onKey = (event: KeyboardEvent, index: number) => {
    const next = { ArrowRight: index + 1, ArrowLeft: index - 1, Home: 0, End: PAIR_WAYS.length - 1 }[event.key]
    if (next === undefined) return
    event.preventDefault()
    const to = (next + PAIR_WAYS.length) % PAIR_WAYS.length
    pick(PAIR_WAYS[to]!)
    tabs.current[to]?.focus()
  }

  return (
    <SettingsCard
      id={`${id}-title`}
      icon={Plug}
      title={made.again ? t('web.settings.machines.pair.titleAgain', { name: made.again.name }) : t('web.settings.machines.pair.title')}
      subtitle={
        machine ? t('web.settings.machines.pair.used')
        : isOver ? t('web.settings.machines.pair.over')
        : <>{t('web.settings.machines.pair.text', { count: minutes })}{made.again && <> {t('web.settings.machines.pair.keeps')}</>}</>
      }
      footer={
        <div className="flex flex-wrap items-center justify-end gap-2">
          {isOver && <PrimaryButton disabled={busy} onClick={onAgain} data-pair-new-key="">{t('web.settings.machines.pair.newKey')}</PrimaryButton>}
          <SecondaryButton onClick={onClose} data-pair-close="">{t(machine ? 'web.settings.machines.pair.done' : 'web.settings.machines.pair.close')}</SecondaryButton>
        </div>
      }
    >
      {!isOver && (
        <div className="flex min-w-0 flex-col gap-3" data-pair-machine={machine ? 'used' : 'waits'}>
          <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
            <div role="tablist" aria-label={t('web.settings.machines.pair.ways')} className="flex w-fit max-w-full gap-1 rounded-lg bg-sunken p-1">
              {PAIR_WAYS.map((one, index) => (
                <button
                  key={one}
                  ref={(el) => { tabs.current[index] = el }}
                  type="button"
                  role="tab"
                  id={`${id}-tab-${one}`}
                  aria-selected={way === one}
                  aria-controls={`${id}-commands`}
                  tabIndex={way === one ? 0 : -1}
                  onClick={() => pick(one)}
                  onKeyDown={(event) => onKey(event, index)}
                  className={`rounded-md px-3 py-1.5 text-label-sm font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${way === one ? 'bg-raised text-accent shadow-lift-1' : 'text-secondary hover:text-foreground'}`}
                >
                  {t(PAIR_WAY_KEYS[one])}
                </button>
              ))}
            </div>
            {!machine && !asksFirst && (
              <div className="flex flex-wrap items-center gap-2">
                <span role="status" className="text-label-sm text-secondary">{copied === null ? '' : t(copied ? 'web.settings.machines.pair.copied' : 'web.settings.machines.pair.copyFailed')}</span>
                <SecondaryButton onClick={() => void copyText(commands.join('\n')).then(() => setCopied(true), () => setCopied(false))} data-pair-copy="">{t('web.settings.machines.pair.copy')}</SecondaryButton>
              </div>
            )}
          </div>
          {asksFirst ? (
            <div role="tabpanel" id={`${id}-commands`} aria-labelledby={`${id}-tab-${way}`} className="flex min-w-0 flex-col gap-3" data-pair-asks={way}>
              <Notice tone="info">{t('web.settings.machines.pair.noContainer')}</Notice>
              <label className="flex w-fit items-start gap-2 text-label-sm">
                <input type="checkbox" className="mt-0.5 size-4 accent-accent-solid focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus" checked={false} onChange={() => setIsAccepted(true)} data-pair-accept="" />
                {t('web.settings.machines.pair.accept')}
              </label>
            </div>
          ) : (
            <div role="tabpanel" id={`${id}-commands`} aria-labelledby={`${id}-tab-${way}`} dir="ltr" tabIndex={0} className="min-w-0 overflow-x-auto rounded-lg bg-[#14191b] px-4 py-3 font-mono text-label-sm text-[#e6eceb] outline-none [font-variant-ligatures:none] focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2 focus-visible:ring-offset-background">
              <pre className="whitespace-pre" data-pair-commands="">{commands.map((line, index) => <span key={index}>{index > 0 && '\n'}<Command line={line} secret={made.key} /></span>)}</pre>
              {machine && <CameOf machine={machine} />}
            </div>
          )}
          {!machine && !asksFirst && <p className="text-label-sm text-secondary">{t(PAIR_HINT_KEYS[way])}</p>}
          {!machine && newestVersion === null && way !== 'container' && <Notice tone="info">{t('web.settings.machines.pair.noProgram')}</Notice>}
        </div>
      )}
    </SettingsCard>
  )
}
