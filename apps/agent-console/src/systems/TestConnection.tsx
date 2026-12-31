/** Asks the system whose account a connection has. It changes nothing there, so a second time does no harm. */
import { useState } from 'react'
import type { ApiError, Answer } from '../api/client.ts'
import { useConsole, useTexts } from '../state/console.tsx'
import { failureOf, Lost } from '../state/lost.ts'
import { Button } from '../ui/Button.tsx'
import { ErrorNotice } from '../ui/ErrorNotice.tsx'
import { Notice } from '../ui/Notice.tsx'
import { visible } from '../ui/outside.ts'
import { Said } from '../ui/Voice.tsx'
import type { Connected } from './state.ts'

export const mayTest = (roles: readonly string[]): boolean => roles.includes('operator') || roles.includes('administrator')

type Tested = Pick<Answer<'connections.test'>, 'ok' | 'code' | 'message' | 'steps'>

const ACCOUNT_OPEN: ReadonlySet<string> = new Set(['in_message', 'no_person_access', 'not_proven'])

/**
 * The test found nothing wrong, and it could not find out whether the system takes the account: a stranger gets the same answer, whoever tests has
 * no account of their own there, or the sign-in stands inside of a message and a test sends none. Nobody says of such a connection that it works.
 */
export const isAccountOpen = ({ steps }: Pick<Tested, 'steps'>): boolean => steps.some(({ question, state, code }) => question === 'sign_in' && state === 'not_tested' && code !== undefined && ACCOUNT_OPEN.has(code))

export interface TestConnectionProps {
  area: string
  connection: Pick<Connected, 'name' | 'ready'>
  /** The list then says how it stands now. */
  refresh(): Promise<void>
}

export function TestConnection({ area, connection: { name, ready: { system, way } }, refresh }: TestConnectionProps) {
  const { t } = useTexts()
  const { client } = useConsole()
  const [state, setState] = useState<'idle' | 'asks' | { tested: Tested } | Lost | ApiError>('idle')
  const test = async (): Promise<void> => {
    setState('asks')
    try {
      const tested = await client('connections.test', { params: { area, connection: name } })
      await refresh()
      setState({ tested })
    } catch (error) {
      setState(failureOf(error))
      void refresh()
    }
  }
  const tested = typeof state === 'object' && 'tested' in state ? state.tested : null
  return (
    <div className="flex flex-col items-start gap-2">
      <Button className="whitespace-nowrap" aria-label={t('connections.test.of', { connection: name })} disabled={state === 'asks'} onClick={() => void test()}>
        {t('connections.test')}
      </Button>
      <Said when={state} className="text-label empty:hidden">
        {state === 'asks' ? t('connections.test.asks', { system }) : tested?.ok ? t(way === 'none' ? 'connections.test.works.none' : isAccountOpen(tested) ? 'connections.test.answers' : 'connections.test.works', { system }) : null}
      </Said>
      <div role="alert" className="empty:hidden">
        {state instanceof Lost && <Notice kind="bad">{t('connections.test.unsure')}</Notice>}
        {tested && !tested.ok && <Notice kind="bad">{problemWords(t, system, tested.code ?? '', tested.message ?? '')}</Notice>}
      </div>
      {state !== 'idle' && state !== 'asks' && !tested && !(state instanceof Lost) && <ErrorNotice error={state as ApiError} />}
    </div>
  )
}

/** Why a system could not be asked. What it said itself is in English, and stands behind our sentence. */
export function problemWords(t: ReturnType<typeof useTexts>['t'], system: string, code: string, message: string): string {
  if (code === 'sign_in_needed') return t('connections.problem.sign_in_needed', { system })
  if (code === 'no_secret') return t('connections.account.waits.key')
  if (code === 'people_missing') return t('connections.problem.people_missing', { reason: visible(message) })
  return code === 'rights_missing' ? t('connections.problem.rights_missing') : t('connections.problem.other', { system, reason: visible(message) })
}
