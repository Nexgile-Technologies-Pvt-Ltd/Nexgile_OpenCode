/** The place of the menu "Help" in a frame. Its code comes only in an area with short tours. */
import { withLateTexts } from '../i18n/index.ts'
import { isHere } from '../pages/index.ts'
import type { ToursProps } from '../tours/Tours.tsx'
import { Quietly } from './Quietly.tsx'

const load = async () => (await withLateTexts(import('../tours/Tours.tsx'), 'tour')).Tours

export const Help = (props: ToursProps) => <Quietly load={load} isOn={isHere({ feature: 'tours' }, props.area)} {...props} />
