/**
 * RVW-4: what the last press on the offered changes did: how many are in the text and how many wait, why one was not taken, and **Undo** for
 * all of the step. It stays until the next press or until it is closed, also while the person looks at another tab beside the text.
 */
import { useTranslation } from 'react-i18next'
import { X } from 'lucide-react'
import { SecondaryButton } from '../../pages/page-parts'
import { COMMENT_BUTTON } from './buttons'
import type { Offers } from './useOffers'

const COUNTS = [
  ['accepted', 'specs.comments.offers.accepted'],
  ['waits', 'specs.comments.offers.waits'],
  ['back', 'specs.comments.offers.back'],
  ['kept', 'specs.comments.flags.said.kept'],
  ['elsewhere', 'specs.comments.flags.said.elsewhere'],
  ['notElsewhere', 'specs.comments.flags.said.notElsewhere'],
] as const

export function OffersSaid({ offers }: { offers: Pick<Offers, 'step' | 'isUndoing' | 'onUndo' | 'onPutAway'> }) {
  const { t } = useTranslation()
  const { step, isUndoing } = offers
  return (
    <div className={step ? 'sticky top-0 z-local flex items-start gap-2 rounded-lg border border-border bg-raised p-2.5 text-label-sm shadow-elev-2' : 'sr-only'} data-offers-said="">
      <div role="status" className="flex min-w-0 flex-1 flex-col gap-1">
        {COUNTS.map(
          ([what, key]) =>
            step !== null &&
            step[what] > 0 && (
              <p key={what} className="font-medium" data-offers-count={what}>
                {t(key, { count: step[what] })}
              </p>
            ),
        )}
        {step?.notes.map(({ name, key }, i) => (
          <p key={`${i}-${key}`} className="wrap-anywhere" data-offers-note={key}>
            {step.isOfSeveral && name ? t('specs.comments.offers.note', { name, reason: t(key) }) : t(key)}
          </p>
        ))}
        {step?.failed && (
          <p className="text-destructive" data-offers-failed={step.failed}>
            {t(step.failed)}
          </p>
        )}
      </div>
      {step && step.undo.length > 0 && (
        <SecondaryButton className={`shrink-0 ${COMMENT_BUTTON}`} disabled={isUndoing} aria-busy={isUndoing || undefined} onClick={offers.onUndo} data-offers-undo="">
          {t(isUndoing ? 'specs.comments.offers.undoing' : 'specs.comments.offers.undo')}
        </SecondaryButton>
      )}
      {step && (
        <button type="button" aria-label={t('specs.comments.offers.close')} onClick={offers.onPutAway} disabled={isUndoing} className="inline-flex size-7 shrink-0 items-center justify-center rounded-md text-foreground/70 outline-none hover:bg-fill-hover focus-visible:ring-2 focus-visible:ring-accent pointer-coarse:size-11" data-offers-close="">
          <X aria-hidden="true" className="size-4" />
        </button>
      )}
    </div>
  )
}
