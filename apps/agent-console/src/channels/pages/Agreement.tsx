/** The yes of an administrator to a chat program that belongs to another company: who gave it and when, the way to give it, and the way to take it back. */
import { useEffect, useRef } from 'react'
import { ApiError } from '../../api/client.ts'
import type { TextKey } from '../../i18n/index.ts'
import { maySee, type AreaOfMe } from '../../pages/index.ts'
import { useConsole, useTexts } from '../../state/console.tsx'
import { ErrorWords } from '../../ui/ErrorNotice.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { visible } from '../../ui/outside.ts'
import { ReasonDialog } from '../../ui/ReasonDialog.tsx'
import { momentIn } from '../../ui/time.ts'
import type { Held } from '../form.ts'

interface AgreementProps {
  area: AreaOfMe
  held: Held
  agreement: NonNullable<Held['agreement']>
  /** When the page heard last what holds. */
  at: number | null
  refresh(): void
  onDone(text: TextKey): void
}

export function Agreement({ area, held: { channel, title, timeZone }, agreement: { by, at: agreedAt }, at, refresh, onDone }: AgreementProps) {
  const { t, language } = useTexts()
  const { client } = useConsole()
  const isThere = by !== null
  /** What was sent, until somebody knows that it holds. */
  const sent = useRef<boolean | null>(null)
  const done = (): void => {
    if (sent.current === null) return
    onDone(sent.current ? 'channels.said.agreed' : 'channels.said.notAgreed')
    sent.current = null
  }
  // the page hears it before the answer comes, or the answer got lost: the dialog is gone with its button
  useEffect(() => {
    if (sent.current === isThere) done()
  }, [isThere])
  const may = maySee({ needs: 'channels.agree' }, area.roles)
  const dialog = (agrees: boolean) => {
    const word = agrees ? 'give' : 'end'
    return (
      <ReasonDialog
        key={word}
        label={t(agrees ? 'channels.agreement.give' : 'channels.agreement.end', { channel: title })}
        look={agrees ? 'main' : 'usual'}
        title={t(`channels.agreement.${word}.title`, { channel: title })}
        confirm={t(`channels.agreement.${word}.now`)}
        reasonLabel={t('changes.reason')}
        send={async (reason) => {
          sent.current = agrees
          try {
            await client('channels.agree', { params: { area: area.id, channel }, body: { agrees, reason } })
          } catch (error) {
            if (error instanceof ApiError) sent.current = null
            throw error
          }
        }}
        failed={({ error, isHeard }) => (error === null ? <Notice kind="bad">{t(isHeard ? 'shell.notDone' : 'changes.unsure')}</Notice> : <ErrorWords error={error} />)}
        refresh={refresh}
        at={at}
        said={() => ''}
        onDone={() => {
          done()
          refresh()
        }}
        goesAway
      >
        <p className="text-label">{t(agrees ? 'channels.agreement.hint' : 'channels.agreement.end.more', { channel: title })}</p>
      </ReasonDialog>
    )
  }
  if (!isThere) {
    return (
      <Notice kind="bad" title={t('channels.agreement.none', { channel: title })}>
        <p>{t('channels.agreement.hint', { channel: title })}</p>
        {may ? <div className="mt-2">{dialog(true)}</div> : <p>{t('channels.agreement.who')}</p>}
      </Notice>
    )
  }
  return (
    <div>
      <h3 className="mb-1 text-label font-medium">{t('channels.agreement')}</h3>
      <p className="text-label">{t('channels.agreement.by', { who: visible(by.name ?? by.id), at: momentIn(language, Date.parse(agreedAt!), timeZone) })}</p>
      <p className="mb-2 text-label text-secondary">{t('channels.agreement.hint', { channel: title })}</p>
      {may && dialog(false)}
    </div>
  )
}
