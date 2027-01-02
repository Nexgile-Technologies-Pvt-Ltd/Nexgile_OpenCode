/**
 * What words mean for whoever looks (USE-1, docs/cloud/data-questions.md, "With the company map"): a chat asked back once which of several things they mean, and goes by that from then on, and so does
 * Ask. Here they see it and take it away, and are asked again. Nobody else sees it. Nothing is shown where nothing was kept.
 */
import { useEffect, useRef, useState } from 'react'
import { X } from 'lucide-react'
import type { CompanyMapWordChoice, PlatformClient } from '@nexgile/platform-client'
import { written } from '@nexgile/agent-spec/signs'
import { NotRead } from '../../cloud/data/parts'
import { Ask, Refusal } from '../../cloud/data/kept-parts'
import { LINK } from '../../cloud/looks'
import { useAnswer } from '../../cloud/use-answer'
import { useStep } from '../../cloud/use-step'
import { kindWord } from '../../studio/ontology/entry-name'
import { useMapText } from '../../studio/ontology/map-text'

export interface ChosenWordsProps {
  client: Pick<PlatformClient, 'call'>
  orgId: string
  /** Another one when something may have been chosen: a chat came to its end. */
  stamp: string
  /** How the card looks where it stands. */
  className: string
}

export function ChosenWords({ client, orgId, stamp, className }: ChosenWordsProps) {
  const t = useMapText()
  const read = useAnswer(orgId, async (signal) => (await client.call('companyMapWords.list', { params: { orgId } }, { signal })).items)
  const { busy, error, run } = useStep()
  const [isClearing, setClearing] = useState(false)
  const [said, setSaid] = useState('')
  const heading = useRef<HTMLHeadingElement>(null)
  const { again } = read
  const first = useRef(stamp)
  useEffect(() => {
    if (first.current === stamp) return
    first.current = stamp
    again()
  }, [stamp, again])
  const forget = async (one: CompanyMapWordChoice | null) => {
    await client.call('companyMapWords.forget', { params: { orgId }, query: one ? { id: one.id } : {} })
    read.put(one ? (read.value ?? []).filter(({ id }) => id !== one.id) : [])
    setClearing(false)
    setSaid(one ? t('companyMap.chat.words.forgotten', { word: written(one.word) }) : t('companyMap.chat.words.forgottenAll'))
    // the button that was pressed goes with its line
    heading.current?.focus()
  }
  const { value: items } = read
  const title = t('companyMap.chat.words.title')
  return (
    <>
      <p role="status" className="sr-only">{said}</p>
      {items === null && read.error === null && <div data-answer-waits="" />}
      {items === null && read.error !== null && <section aria-label={title} className={className} data-chosen-words="unread"><h2 className="text-label font-semibold">{title}</h2><NotRead error={read.error} reading={read.reading} onRetry={again} /></section>}
      {items !== null && items.length > 0 && (
        <section aria-label={title} className={className} data-chosen-words={items.length}>
          <div className="flex min-w-0 items-baseline justify-between gap-2">
            <h2 ref={heading} tabIndex={-1} className="text-label font-semibold outline-none">{title}</h2>
            {items.length > 1 && <button type="button" className={`${LINK} inline-flex min-h-7 shrink-0 items-center text-label-sm pointer-coarse:min-h-11`} aria-haspopup="dialog" onClick={() => setClearing(true)} data-forget-words="">{t('companyMap.chat.words.forgetAll')}</button>}
          </div>
          <p className="text-label-sm text-secondary">{t('companyMap.chat.words.about')}</p>
          <ul role="list" className="-mx-2 flex max-h-72 min-w-0 flex-col overflow-y-auto">
            {items.map((one) => (
              <li key={one.id} className="flex min-w-0 items-start gap-1 rounded-md px-2 py-1" data-chosen-word={one.word}>
                <span className="flex min-w-0 flex-1 flex-col py-0.5 text-label">
                  <span className="wrap-anywhere"><span dir="auto" className="text-secondary">{t('companyMap.chat.words.word', { word: written(one.word) })}</span>{one.means && <>{' '}<strong dir="auto" className="font-semibold" data-word-means="">{written(one.means.title)}</strong></>}</span>
                  {one.means === null
                    ? <span className="text-label-sm text-secondary" data-word-gone="">{t('companyMap.chat.words.gone')}</span>
                    : <span dir="auto" className="line-clamp-2 text-label-sm text-secondary wrap-anywhere">{one.means.about === null ? kindWord(t, one.means.kind) : written(one.means.about)}</span>}
                </span>
                <button
                  type="button" disabled={busy} aria-label={t('companyMap.chat.words.forgetOne', { word: written(one.word) })} title={t('companyMap.chat.words.forget')} onClick={() => run(() => forget(one))} data-forget-word=""
                  className="inline-flex size-7 shrink-0 items-center justify-center rounded-md text-secondary outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-accent pointer-coarse:size-11"
                ><X aria-hidden="true" className="size-4" /></button>
              </li>
            ))}
          </ul>
          <Refusal error={error} />
        </section>
      )}
      {isClearing && <Ask name="map-words-forget" title={t('companyMap.chat.words.forgetAllTitle')} about={t('companyMap.chat.words.forgetAllAbout')} button={t('companyMap.chat.words.forgetAll')} act={() => forget(null)} onClose={() => setClearing(false)} />}
    </>
  )
}
