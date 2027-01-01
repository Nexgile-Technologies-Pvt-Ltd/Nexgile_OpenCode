/** What a chat shows of the company map (USE-1): its code and the texts of the map load when something of it is shown. */
import { lazy } from 'react'
import { i18n } from '@nexgile/shared/i18n'
import { withMapStrings } from '../../app-strings'

export const FromTheMap = lazy(withMapStrings(i18n, () => import('../../company-map/chat/FromTheMap')))
/** A question that a chat on a computer asked (USE-2). */
export const AskedOnComputer = lazy(withMapStrings(i18n, () => import('../../company-map/ask/AskedOnComputer')))
