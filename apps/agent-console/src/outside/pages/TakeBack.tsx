/** Whoever has pressed the wrong one takes it back, as long as nothing has come of it. Then the page asks again, and the same link of the email works (docs/agents/outside-answers.md). */
import { useEffect, useState } from 'react'
import { SendingNotice } from '../../inbox/pages/SendingNotice.tsx'
import { isBlocked, useSend } from '../../inbox/use-send.ts'
import { useNow, useTexts } from '../../state/console.tsx'
import { Button } from '../../ui/Button.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { aheadIn } from '../../ui/time.ts'
import type { AskedPage } from '../link.ts'
import type { YesOrNoProps } from './YesOrNo.tsx'

export interface TakeBackProps extends Pick<YesOrNoProps, 'at' | 'refresh'> {
  /** `until`: then it counts. Null: when others have answered too. Without all of it, it counts. */
  may: AskedPage['takeBack']
  takeBack(): ReturnType<YesOrNoProps['send']>
}

export function TakeBack({ may, at, refresh, takeBack }: TakeBackProps) {
  const { t, language } = useTexts()
  const { state, send } = useSend(refresh)
  const [isLate, setLate] = useState(false)
  const now = useNow(500)
  const left = may?.until == null ? Infinity : Date.parse(may.until) - now
  const isOver = left <= 0
  // the page hears what holds, and the button goes
  useEffect(() => {
    if (isOver) void refresh()
  }, [isOver])
  const press = (): Promise<void> =>
    send(takeBack, async ({ outcome }) => {
      // the page that comes then says so (`AnswerPage.tsx`)
      if (outcome !== 'taken') setLate(true)
      await refresh()
    })
  return (
    <div className="mt-6 space-y-3">
      <div role="alert" className="empty:hidden">
        {isLate && <Notice kind="bad">{t('answer.back.late')}</Notice>}
      </div>
      {may && !isLate && !isOver && (
        <div className="space-y-3 border-t border-subtle pt-4">
          <p>{may.until === null ? t('answer.back.waits') : t('answer.back.ahead', { ahead: aheadIn(language, left) })}</p>
          <Button disabled={isBlocked(state, at)} onClick={() => void press()}>
            {t('answer.back')}
          </Button>
        </div>
      )}
      <SendingNotice state={state} at={at} sent="other" became="nothing" />
    </div>
  )
}
