/** The words of the designs for emails (STP-3): what was taken out of an HTML, what is missing in it, and why a step was refused. */
import type { TFunction } from 'i18next'
import { MAIL_PLACES, type MailDesign, NEEDED_PLACES, readColour, wordsOn, writeColour } from '@nexgile/agent-spec/mail-designs'
import { StudioMailDesignConflict, type StudioMailDesignRefusal } from '@nexgile/platform-client'
import { formatList } from '../../format'
import { codeOf, detailsOf, reasonOf, serviceWords } from '../../shell/errors'
import { lockedOf, studioProblem, type StudioProblem } from '../studio-errors'

const REFUSED: Readonly<Record<StudioMailDesignRefusal, string>> = {
  name_taken: 'studio.mailDesigns.refused.nameTaken', changed: 'studio.mailDesigns.refused.changed', no_draft: 'studio.mailDesigns.refused.changed', not_waiting: 'studio.mailDesigns.refused.changed',
  is_waiting: 'studio.mailDesigns.refused.isWaiting', not_ready: 'studio.mailDesigns.refused.notReady', front_not_allowed: 'studio.mailDesigns.refused.frontNotAllowed', no_key: 'studio.mailDesigns.refused.noKey',
  key_changed: 'studio.mailDesigns.refused.keyChanged', signature: 'studio.releases.refused.signature', front_in_use: 'studio.mailDesigns.refused.frontInUse',
}
const LIMITS: Readonly<Record<string, string>> = { studio_mail_designs: 'studio.mailDesigns.refused.tooMany', studio_mail_fronts: 'studio.mailDesigns.refused.tooManyFronts' }

export function designProblem(t: TFunction, error: unknown): StudioProblem | { text: string } {
  const code = codeOf(error)
  if (reasonOf(error) === 'no_mail') return { text: t('studio.mailDesigns.refused.noMail') }
  if (code === 'conflict' && !lockedOf(error)) return { text: t(REFUSED[StudioMailDesignConflict.safeParse(detailsOf(error)).data?.reason ?? 'changed']) }
  const { limit, max } = detailsOf(error)
  if (code === 'limit_reached' && typeof limit === 'string' && LIMITS[limit]) return { text: t(LIMITS[limit], { most: String(max) }) }
  if (reasonOf(error) === 'no_address') return { text: t('studio.mailDesigns.refused.noAddress') }
  if (code === 'validation_failed') return { text: t('studio.mailDesigns.refused.wrong') }
  if (code === 'payload_too_large') return { text: t('studio.mailDesigns.refused.tooLarge') }
  const ofService = serviceWords(error)
  if (ofService) return ofService
  if (code === 'unavailable') return { text: t('studio.mailDesigns.refused.notSent') }
  return studioProblem(error)
}

/** "{{no}}, the way to say no". */
export const placeWords = (t: TFunction, place: string): string => t('studio.mailDesigns.own.place', { place: `{{${place}}}`, what: t(`studio.mailDesigns.own.places.${place}`) })
export const placesList = (t: TFunction, places: readonly string[]): string => formatList(places.map((place) => placeWords(t, place)))

/** With what an own HTML begins: it has every place once, and looks like something. `name`: what stands in the header. */
export function firstHtml(design: MailDesign): string {
  const { header } = design.colours
  const ground = readColour(header)
  return `<table width="600">
  <tr><td style="background-color: ${header}; color: ${ground ? writeColour(wordsOn(ground)) : '#ffffff'}; padding: 18px 24px">
    ${design.logo ? '{{logo}} ' : ''}{{header}}
  </td></tr>
  <tr><td style="padding: 24px">
    <h1 style="font-size: 20px">{{title}}</h1>
    {{text}}
    {{facts}}
    {{button}}
    {{no}}
  </td></tr>
  <tr><td style="padding: 16px 24px; font-size: 13px; color: #52606d">
    {{who}}
    {{address}}
    {{footer}}
  </td></tr>
</table>
`
}
export const OPTIONAL_PLACES = MAIL_PLACES.filter((place) => !(NEEDED_PLACES as readonly string[]).includes(place))
