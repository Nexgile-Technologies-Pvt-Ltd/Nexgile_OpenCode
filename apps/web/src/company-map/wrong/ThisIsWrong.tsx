/**
 * "This is wrong" below an answer about data, in each place where one stands (DRF-5, docs/cloud/company-map-wrong-answers.md): the button, and what became of what this person said of it. It stands
 * among the actions of the card, and the line about it below them.
 */
import { lazy, Suspense, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { LoaderCircle, MessageSquareWarning } from 'lucide-react'
import type { MapWrongAbout, MapWrongSaid } from '@nexgile/platform-client'
import { ANSWER_BUTTON } from '@nexgile/ui/data-answer'
import { FOCUS, LINK } from '../../cloud/looks'
import { useStep } from '../../cloud/use-step'
import { RequestError } from '../../notifications/RequestError'
import { sessionStore } from '../../shell/session'
import { ShellLink } from '../../shell/ShellLink'
import { mapPath } from '../paths'
import { ENDED, type SaidStore, saidStore, type SayClient, useSaid } from './said'
import type { SaidOf } from './SayDialog'
import { stateWords, wrongProblem } from './words'

const SayDialog = lazy(() => import('./SayDialog'))

export interface ThisIsWrongProps {
  place: { client: SayClient; orgId: string; slug: string }
  about: MapWrongAbout
  card: SaidOf
  /** Whoever knows a rule of the source can write it down instead (USE-10). */
  note?: { source: string; onNote(): void } | null
}
export default function ThisIsWrong({ place: { client, orgId, slug }, about, card, note = null }: ThisIsWrongProps) {
  const { t } = useTranslation()
  const store = saidStore(client, sessionStore.snapshot().session?.user.id ?? '', orgId)
  const said = useSaid(store, about)
  const [isOpen, setOpen] = useState(false)
  return (
    <>
      <button type="button" className={ANSWER_BUTTON} aria-haspopup="dialog" onClick={() => setOpen(true)} data-this-is-wrong={about.kind}><MessageSquareWarning aria-hidden="true" />{t('companyMap.wrong.button')}</button>
      {said && <Became store={store} said={said} slug={slug} />}
      {isOpen && (
        <Suspense fallback={null}>
          <SayDialog store={store} about={about} card={card} before={said && !ENDED.has(said.state) ? said : null} note={note && { source: note.source, onNote: () => { setOpen(false); note.onNote() } }} onClose={() => setOpen(false)} />
        </Suspense>
      )}
    </>
  )
}

/** Said aloud when it changes while somebody is there, and not for each answer of a page that was opened again. */
function Became({ store, said, slug }: { store: SaidStore; said: MapWrongSaid; slug: string }) {
  const { t } = useTranslation()
  const { busy, error, run } = useStep()
  const { state } = said
  const first = useRef(state)
  const [isNews, setNews] = useState(state === 'looking')
  useEffect(() => { if (first.current !== state) setNews(true) }, [state])
  return (
    <div className="order-last flex min-w-0 basis-full flex-wrap items-baseline gap-x-3 gap-y-1 text-label-sm" data-wrong-state={state} data-wrong-reason={said.reason ?? undefined}>
      <span role={isNews ? 'status' : undefined} className="min-w-0 text-secondary wrap-anywhere">
        {state === 'looking' && <LoaderCircle aria-hidden="true" className="me-1.5 inline size-3.5 align-text-bottom text-accent motion-safe:animate-spin" />}{stateWords(said, t).join(' ')}
        {said.sentence !== null && state !== 'refused' && <> <bdi data-wrong-sentence="">{said.sentence}</bdi></>}
      </span>
      <ShellLink href={mapPath(slug, 'quality', `wrong=${said.wrongId}`)} className={`${LINK} max-sm:inline-flex max-sm:min-h-11 max-sm:items-center`} data-wrong-more="">{t('companyMap.wrong.more')}</ShellLink>
      {!ENDED.has(state) && <button type="button" disabled={busy} className={`${LINK} ${FOCUS} max-sm:inline-flex max-sm:min-h-11 max-sm:items-center`} onClick={() => run(() => store.takeBack(said.id))} data-wrong-take-back="">{t('companyMap.wrong.takeBack')}</button>}
      {error !== null && <div className="basis-full"><RequestError problem={wrongProblem(error)} /></div>}
    </div>
  )
}
