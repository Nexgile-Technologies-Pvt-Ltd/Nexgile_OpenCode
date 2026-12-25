/** An access key in the list: what it may do, who made it, whether it is used, and for administrators the way to end it. */
import { useId, useRef, useState } from 'react'
import { ApiError, type Answer } from '../../api/client.ts'
import type { TextKey } from '../../i18n/index.ts'
import { useConsole, useTexts } from '../../state/console.tsx'
import { failureOf, Lost } from '../../state/lost.ts'
import { Button } from '../../ui/Button.tsx'
import { ErrorNotice } from '../../ui/ErrorNotice.tsx'
import { NoAnswer } from '../../ui/NoAnswer.tsx'
import { visible } from '../../ui/outside.ts'
import { momentIn } from '../../ui/time.ts'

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
  const { t, language } = useTexts()
  const { text, at, isOver } = endOfKey(access, now)
  const moment = (time: string): string => momentIn(language, Date.parse(time))
  const { worker, agent } = access
  return (
    <li className="px-4 py-3">
      <p className="font-medium break-words">{visible(access.name)}</p>
      <p className="text-label text-secondary">
        {t(`role.${access.role}`)} · <code className="font-mono text-mono-ui">{access.start}…</code>
      </p>
      {worker && <p className="text-label break-words">{t('keys.for.worker', { connection: worker.connection, functions: visible(worker.functions.join(', ')) })}</p>}
      {agent && <p className="text-label break-words">{t('keys.for.agent', agent)}</p>}
      <p className="text-label">{t(text, { at: moment(at) })}</p>
      <p className="text-label text-secondary">
        {t('keys.madeBy', { who: access.createdByName === null ? t('undo.somebody') : visible(access.createdByName), at: moment(access.createdAt) })}{' '}
        {access.lastUsedAt === null ? t('keys.neverUsed') : t('keys.usedAt', { at: moment(access.lastUsedAt) })}
      </p>
      {mayTakeBack && !isOver && <TakeBack area={area} access={access} {...change} />}
    </li>
  )
}

function TakeBack({ area, access, at, refresh, onTaken, onLost }: Omit<OneKeyProps, 'now' | 'mayTakeBack'>) {
  const { t } = useTexts()
  const { client } = useConsole()
  const id = useId()
  const { id: key, name, role } = access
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
      {state === 'idle' ? (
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
      ) : (
        <div role="group" aria-labelledby={`${id}-more`} className="space-y-3">
          <p id={`${id}-more`} className="text-label font-medium">
            {t(role === 'worker' ? 'keys.takeBack.worker' : 'keys.takeBack.more')}
          </p>
          <div className="flex flex-wrap gap-3">
            <Button autoFocus look="danger" disabled={state === 'sends'} onClick={() => void takeBack()}>
              {t('keys.takeBack.sure')}
            </Button>
            <Button disabled={state === 'sends'} onClick={() => setState('idle')}>
              {t('reason.back')}
            </Button>
          </div>
        </div>
      )}
      <div role="alert" className="mt-3 empty:hidden">
        {state instanceof Lost && <NoAnswer text="keys.takeBack.unsure" at={at} lost={state} />}
      </div>
      {state instanceof ApiError && <ErrorNotice error={state} />}
    </div>
  )
}
