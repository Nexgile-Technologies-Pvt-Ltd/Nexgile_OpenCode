/** What somebody asked before (USE-10): only theirs, for 90 days, and they can delete each of them or all. A press opens one again and counts it with the numbers of now. */
import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { X } from 'lucide-react'
import type { MapAskQuestion } from '@nexgile/platform-client'
import { TextWithSigns } from '@nexgile/ui/hidden-sign'
import { NotRead } from '../../cloud/data/parts'
import { CARD, LINK } from '../../cloud/looks'
import { useRows } from '../../cloud/use-rows'
import { formatDateTime } from '../../format'
import { DangerButton, SecondaryButton } from '../../pages/page-parts'
import { ListSearch } from '../../settings/components/SettingsList'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import { useSettled } from '../../settings/components/use-settled'
import { Refusal } from '../../cloud/data/kept-parts'
import { useStep } from '../../cloud/use-step'
import { statusOf } from '../../shell/errors'
import { platform } from '../../shell/platform'
import { ShellLink } from '../../shell/ShellLink'
import { askPath } from './ask-words'

const SEARCH_FROM = 8

export function AskedBefore({ orgId, slug, shown, stamp, onForgotten }: {
  orgId: string
  slug: string
  /** The question that the page shows. */
  shown: string | null
  /** Another one when something was asked or came to its end. */
  stamp: string
  /** `one`: each time that its words were asked. */
  onForgotten(one: MapAskQuestion | 'all'): void
}) {
  const { t } = useTranslation()
  const [text, setText] = useState('')
  const query = useSettled(text.trim(), 250)
  const [isClearing, setClearing] = useState(false)
  const [said, setSaid] = useState('')
  const heading = useRef<HTMLHeadingElement>(null)
  const { busy, error, run } = useStep()
  const rows = useRows<MapAskQuestion>(`${orgId}|${query}`, (page, signal) => platform.call('companyMap.ask.questions', { params: { orgId }, query: { ...page, ...(query && { query }) } }, { signal }), ({ id }) => id)
  const { items, again } = rows
  const first = useRef(stamp)
  useEffect(() => {
    if (first.current === stamp) return
    first.current = stamp
    again()
  }, [stamp, again])
  const gone = (one: MapAskQuestion | 'all', words: string) => {
    onForgotten(one)
    setSaid(words)
    again()
    // the button that was pressed goes with its line
    heading.current?.focus()
  }
  const forget = (one: MapAskQuestion) => run(async () => {
    try {
      await platform.call('companyMap.ask.forget', { params: { orgId, questionId: one.id } })
    } catch (refused) {
      // away already, such as in another tab: that is what was wanted
      if (statusOf(refused) !== 404) throw refused
    }
    gone(one, t('companyMap.ask.before.forgotten'))
  })
  if (items?.length === 0 && query === '' && text === '') return <p role="status" className="sr-only">{said}</p>
  return (
    <section aria-label={t('companyMap.ask.before.title')} className={`${CARD} flex min-w-0 flex-col gap-2 p-4`} data-asked-before={items?.length ?? ''}>
      <div className="flex items-baseline justify-between gap-2">
        <h2 ref={heading} tabIndex={-1} className="text-label-lg font-semibold outline-none">{t('companyMap.ask.before.title')}</h2>
        {items && items.length > 0 && <button type="button" className={LINK} aria-haspopup="dialog" onClick={() => setClearing(true)} data-forget-all="">{t('companyMap.ask.before.forgetAll')}</button>}
      </div>
      <p role="status" className="sr-only">{said}</p>
      {(text !== '' || (items?.length ?? 0) >= SEARCH_FROM) && <div className="flex min-w-0"><ListSearch label={t('companyMap.ask.before.find')} value={text} onChange={setText} /></div>}
      {rows.error !== null && <NotRead error={rows.error} reading={rows.reading} onRetry={again} />}
      {items === null && rows.error === null && <p role="status" className="text-label-sm text-secondary" data-answer-waits="">{t('companyMap.ask.before.reading')}</p>}
      {items?.length === 0 && <p className="text-label-sm text-secondary" data-nothing-found="">{t('companyMap.ask.before.nothing')}</p>}
      {items && items.length > 0 && (
        <ul role="list" aria-busy={rows.isOther || undefined} className={`-mx-2 flex max-h-[26rem] min-w-0 flex-col overflow-y-auto ${rows.isOther ? 'opacity-60' : ''}`}>
          {items.map((one) => (
            <li key={one.id} className="group/asked flex min-w-0 items-start gap-1 rounded-md hover:bg-fill-hover" data-asked-before-one={one.id}>
              <ShellLink
                href={askPath(slug, one.id)} aria-current={one.id === shown ? 'true' : undefined} title={formatDateTime(one.at)}
                className="min-w-0 flex-1 rounded-md px-2 py-1.5 text-label outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent aria-[current=true]:font-semibold pointer-coarse:py-3"
              >
                <span className="line-clamp-2 wrap-anywhere" dir="auto"><TextWithSigns text={one.question} /></span>
                {one.follows && <span className="line-clamp-1 text-caption text-secondary wrap-anywhere" dir="auto">{t('companyMap.ask.before.after', { question: one.follows.question })}</span>}
              </ShellLink>
              <button
                type="button" disabled={busy} aria-label={t('companyMap.ask.before.forgetOne', { question: one.question })} title={t('companyMap.ask.before.forget')} onClick={() => forget(one)} data-forget=""
                className="mt-1 inline-flex size-7 shrink-0 items-center justify-center rounded-md text-secondary outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-accent pointer-coarse:size-11"
              ><X aria-hidden="true" className="size-4" /></button>
            </li>
          ))}
        </ul>
      )}
      {error !== null && !isClearing && <Refusal error={error} />}
      {rows.moreError !== null && <NotRead error={rows.moreError} reading={rows.reading} onRetry={rows.more} />}
      {rows.isMore && !rows.isOther && <SecondaryButton className="self-start" disabled={rows.reading} onClick={rows.more} data-more="">{t('companyMap.ask.before.more')}</SecondaryButton>}
      {isClearing && (
        <SettingsDialog
          name="map-ask-forget" title={t('companyMap.ask.before.forgetAllTitle')} description={<p>{t('companyMap.ask.before.forgetAllAbout')}</p>} busy={busy} onClose={() => setClearing(false)}
          onSubmit={() => run(async () => {
            await platform.call('companyMap.ask.forgetAll', { params: { orgId } })
            setClearing(false)
            setText('')
            gone('all', t('companyMap.ask.before.forgottenAll'))
          })}
          actions={<><SecondaryButton onClick={() => setClearing(false)} disabled={busy}>{t('cloud.common.cancel')}</SecondaryButton><DangerButton type="submit" disabled={busy} data-forget-all-yes="">{t('companyMap.ask.before.forgetAll')}</DangerButton></>}
        >
          <Refusal error={error} />
        </SettingsDialog>
      )}
    </section>
  )
}
