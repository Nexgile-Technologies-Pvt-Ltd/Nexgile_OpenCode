/** The tour of Cowork and the line that tells of it (LST-6), each loaded after the page with the strings of Cowork. */
import { lazy, Suspense } from 'react'
import { i18n } from '@nexgile/shared/i18n'
import { withCoworkStrings } from '../../app-strings'
import { useShellPath } from '../../shell/router'
import type { NewInCoworkProps, PlaceOfTours } from './new-in-cowork'

const Tours = lazy(withCoworkStrings(i18n, () => import('./CoworkTours')))
const Line = lazy(withCoworkStrings(i18n, () => import('./NewInCowork')))

/** Cowork stays mounted while another page of the app is open: Help has its tour only while Cowork is in front of the person. */
const IS_COWORK = /^\/o\/[^/]+\/agents\/(?:open|w\/[^/]+)\/?$/

export function CoworkTours(place: PlaceOfTours) {
  const isHere = IS_COWORK.test(useShellPath())
  return isHere && <Suspense fallback={null}><Tours {...place} /></Suspense>
}

export const NewInCowork = (props: NewInCoworkProps) => <Suspense fallback={null}><Line {...props} /></Suspense>
