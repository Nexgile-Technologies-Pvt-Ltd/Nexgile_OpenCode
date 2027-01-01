/** An access key in the list: what it may do, who made it, whether it is used, and for administrators the way to end it. */
import { useRef, useState } from 'react'
import { ApiError, type Answer } from '../../api/client.ts'
import type { TextKey } from '../../i18n/index.ts'
import { useConsole, useTexts } from '../../state/console.tsx'
import { MemoryRights } from '../../memory/pages/MemoryRights.tsx'
import { failureOf, Lost } from '../../state/lost.ts'
import { Button } from '../../ui/Button.tsx'
import { ErrorNotice } from '../../ui/ErrorNotice.tsx'
import { Lingers } from '../../ui/Lingers.tsx'
import { NoAnswer } from '../../ui/NoAnswer.tsx'
import { Pill } from '../../ui/Pill.tsx'
import { visible } from '../../ui/outside.ts'
import { Question } from '../../ui/Question.tsx'
import { momentIn } from '../../ui/time.ts'
import { ProgramRights } from './ProgramRights.tsx'

export type AccessKey = Answer<'access_keys.list'>['keys'][number]

/** What stands about a key: that it is over, or until when it holds. */
export function endOfKey(key: Pick<AccessKey, 'revokedAt' | 'endsAt'>, now: number): { text: TextKey; at: string; isOver: boolean } {
  if (key.revokedAt) return { text: 'access.key.revoked', at: key.revokedAt, isOver: true }
  const isOver = Date.parse(key.endsAt) <= now
  return { text: isOver ? 'access.key.ended' : 'access.key.until', at: key.endsAt, isOver }
}

export interface OneKeyProps {
  area: string
  access: AccessKey
  now: number
  mayTakeBack: boolean
  /** When the list came. */
  at: number | null
  refresh(): Promise<void>
  /** It does not work any more. */
  onTaken(key: AccessKey): void
  /** No answer came: the list says whether it works. */
  onLost(key: AccessKey): void
}

export function OneKey({ area, access, now, mayTakeBack, ...change }: OneKeyProps) {
  const texts = useTexts()
  const { t, language } = texts
  const { text, at, isOver } = endOfKey(access, now)
  const moment = (time: string): string => momentIn(language, Date.parse(time))
  const { worker, agent, memory, guard, program } = access
  return (
    <li className="px-4 py-3">
      <p className="font-medium break-words">{visible(access.name)}</p>
      <p className="text-label text-secondary">
        {t(`role.${access.role}`)} · {access.clientId === null ? <code className="font-mono text-mono-ui">{access.start}…</code> : t('keys.for.client', { client: visible(access.clientId) })}
      </p>
      {worker && <p className="text-label break-words">{t('keys.for.worker', { connection: worker.connection, functions: worker.functions.map(visible).join(', ') })}</p>}
      {agent && <p className="text-label break-words">{t('keys.for.agent', agent)}</p>}
      {memory && <MemoryRights memory={memory} />}
      {guard && <GuardRights guard={guard} />}
      {program && <ProgramRights program={program} />}
      <p className="text-label">{t(text, { at: moment(at) })}</p>
      <p className="text-label text-secondary">
        {t('keys.madeBy', { who: access.createdByName === null ? t('shell.somebody') : visible(access.createdByName), at: moment(access.createdAt) })}{' '}
        {access.lastUsedAt === null ? t('keys.neverUsed') : t('keys.usedAt', { at: moment(access.lastUsedAt) })}
      </p>
      {mayTakeBack && !isOver && <TakeBack area={area} access={access} {...change} />}
    </li>
  )
}

/** With which policies a program with a model of its own asks, and how often. */
function GuardRights({ guard: { policies, perMinute } }: { guard: NonNullable<AccessKey['guard']> }) {
  const { t, language } = useTexts()
  return (
    <p className="mt-1 flex flex-wrap gap-1 text-label">
      <Pill tone="good">{policies === null ? t('keys.guard.all') : t('keys.guard.with', { names: policies.join(', ') })}</Pill>
      {perMinute !== null && <Pill>{t('keys.guard.atMost', { count: perMinute, number: new Intl.NumberFormat(language).format(perMinute) })}</Pill>}
    </p>
  )
}

function TakeBack({ area, access, at, refresh, onTaken, onLost }: Omit<OneKeyProps, 'now' | 'mayTakeBack'>) {
  const { t } = useTexts()
  const { client } = useConsole()
  const { id: key, name, role, clientId } = access
  const [state, setState] = useState<'idle' | 'asks' | 'sends' | Lost | ApiError>('idle')
  const wasAsked = useRef(false)
  const takeBack = async (): Promise<void> => {
    setState('sends')
    try {
      await client('access_keys.revoke', { params: { area, key } })
    } catch (error) {
      // somebody else was faster: it is over, and that is what was wanted
      if (!(error instanceof ApiError && error.code === 'not_found')) {
        const failure = failureOf(error)
        setState(failure)
        if (failure instanceof Lost) onLost(access)
        return void refresh()
      }
    }
    onTaken(access)
    await refresh()
  }
  return (
    <div className="mt-2">
      <Lingers isShown={state === 'idle'}>
        <Button
          autoFocus={wasAsked.current}
          aria-label={t('keys.takeBack.of', { name: visible(name) })}
          onClick={() => {
            wasAsked.current = true
            setState('asks')
          }}
        >
          {t('keys.takeBack')}
        </Button>
      </Lingers>
      <Lingers isShown={state !== 'idle'}>
        <Question
          text={t(role === 'worker' ? 'keys.takeBack.worker' : clientId !== null ? 'keys.takeBack.client' : 'keys.takeBack.more')}
          sure={t(clientId !== null ? 'keys.takeBack' : 'keys.takeBack.sure')}
          isSending={state === 'sends'}
          onSure={() => void takeBack()}
          onBack={() => setState('idle')}
        />
      </Lingers>
      <div role="alert" className="mt-3 empty:hidden">
        {state instanceof Lost && <NoAnswer text="keys.takeBack.unsure" at={at} lost={state} />}
      </div>
      {state instanceof ApiError && <ErrorNotice error={state} />}
    </div>
  )
}
