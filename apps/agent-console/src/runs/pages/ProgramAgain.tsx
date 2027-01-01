/** Lets a program that an agent has written run once more with the same files, to see whether the same comes out (SBX-3). It changes nothing, so a second time does no harm. */
import { useState } from 'react'
import { ApiError, type Answer } from '../../api/client.ts'
import { keyNamed } from '../../i18n/index.ts'
import { Lines } from '../../inbox/pages/ProgramSeen.tsx'
import { useConsole, useTexts } from '../../state/console.tsx'
import { failureOf, Lost } from '../../state/lost.ts'
import { Button } from '../../ui/Button.tsx'
import { ErrorNotice } from '../../ui/ErrorNotice.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { visible } from '../../ui/outside.ts'
import { Said } from '../../ui/Voice.tsx'

type Again = Answer<'runs.program_again'>

export interface ProgramAgainProps {
  area: string
  run: string
  /** Of the event that says what came out of it. */
  number: number
}

export function ProgramAgain({ area, run, number }: ProgramAgainProps) {
  const { t } = useTexts()
  const { client } = useConsole()
  const [state, setState] = useState<'idle' | 'asks' | { again: Again } | Lost | ApiError>('idle')
  const ask = async (): Promise<void> => {
    setState('asks')
    try {
      // a program has up to 50 seconds
      setState({ again: await client('runs.program_again', { params: { area, run, number } }, { timeoutMs: 90_000 }) })
    } catch (error) {
      setState(failureOf(error))
    }
  }
  const again = typeof state === 'object' && 'again' in state ? state.again : null
  const why = state instanceof ApiError && state.reason !== null ? keyNamed(`made.again.why.${state.reason}`) : null
  return (
    <div className="mt-2 ms-4 space-y-2 text-label print:hidden">
      <Button aria-label={t('made.again.of', { number })} disabled={state === 'asks'} onClick={() => void ask()}>
        {t('made.again')}
      </Button>
      <Said isResult when={state} className="empty:hidden">{state === 'asks' ? t('made.again.asks') : again ? t(again.isSame ? 'made.again.same' : 'made.again.other') : null}</Said>
      {again && !again.isSame && <Different again={again} />}
      <div role="alert" className="empty:hidden">
        {state instanceof Lost && <Notice kind="bad">{t('made.again.unsure')}</Notice>}
        {why && <Notice kind="bad">{t(why)}</Notice>}
      </div>
      {state instanceof ApiError && !why && <ErrorNotice error={state} />}
    </div>
  )
}

function Different({ again: { output, errors, files, brokeOff } }: { again: Again }) {
  const { t } = useTexts()
  const limit = brokeOff === null ? null : (keyNamed(`runs.code.limit.${brokeOff}`) ?? 'runs.code.limit.time')
  return (
    <div className="space-y-2">
      {limit && <p>{t('made.again.brokeOff', { why: t(limit) })}</p>}
      {output.isSame ? <p>{t('made.again.output.same')}</p> : output.text === '' ? <p>{t('made.again.output.nothing')}</p> : <Lines title={t('made.again.output.other')} text={output.text} />}
      {!errors.isSame && (errors.text === '' ? <p>{t('made.again.errors.nothing')}</p> : <Lines title={t('made.again.errors.other')} text={errors.text} />)}
      {files.length > 0 && (
        <ul className="list-disc space-y-0.5 ps-5">
          {files.map(({ name, is }) => (
            <li key={name} className="wrap-anywhere">
              {t(`made.again.file.${is}`, { name: visible(name) })}
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
