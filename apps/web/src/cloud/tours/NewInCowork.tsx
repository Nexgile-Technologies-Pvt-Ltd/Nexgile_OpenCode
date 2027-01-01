/** One quiet line in an empty chat (LST-6): that Cowork has more than the chat, the tour and the guide. Once it was closed or the tour was taken, it does not come again. */
import { useSyncExternalStore } from 'react'
import { useTranslation } from 'react-i18next'
import { X } from 'lucide-react'
import { useTalkSwitch } from '../../talk/host'
import { useCoworkPlaces } from '../agents/cowork-places'
import { useWaiting } from '../all-work/waiting'
import { openNewInCowork, type NewInCoworkProps } from './new-in-cowork'
import { toursSeenOf } from './seen'

const LINK = 'min-h-8 rounded-md px-1.5 font-medium text-accent underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus pointer-coarse:min-h-11'

export default function NewInCowork({ org, userId, onClosed }: NewInCoworkProps) {
  const { t } = useTranslation()
  const places = useCoworkPlaces(org)
  const mayTalk = useTalkSwitch(org.orgId)
  const hasAllWork = useWaiting(org.orgId) !== null
  const seen = toursSeenOf(userId, org.orgId)
  const knows = useSyncExternalStore(seen.subscribe, seen.knows)
  // where nothing of it is on there is nothing to show
  if (knows !== false || (places.length === 0 && !mayTalk && !hasAllWork)) return null
  return (
    <div role="group" aria-label={t('cloud.tour.whatIsNew')} className="flex flex-wrap items-center justify-center gap-x-1 text-label-sm text-secondary" data-new-in-cowork="">
      <span className="px-1.5 text-center max-sm:basis-full">{t('cloud.tour.line')}</span>
      <button type="button" className={LINK} onClick={() => seen.ask('cowork_places')}>{t('cloud.tour.show')}</button>
      <button type="button" className={LINK} onClick={openNewInCowork}>{t('cloud.tour.whatIsNew')}</button>
      <button type="button" aria-label={t('cloud.tour.close')} title={t('cloud.tour.close')}
        className="inline-flex size-8 items-center justify-center rounded-md text-tertiary hover:bg-fill-hover hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus pointer-coarse:size-11"
        onClick={() => {
          onClosed()
          seen.keep('cowork_places', { step: null, address: null }).catch(() => { /* It is gone for now, and comes again with the next page. */ })
        }}>
        <X aria-hidden="true" className="size-4" />
      </button>
    </div>
  )
}
