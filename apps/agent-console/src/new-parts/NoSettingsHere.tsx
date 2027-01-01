import { type AreaOfMe, isHere, maySee } from '../pages/index.ts'
import { Notice } from '../ui/Notice.tsx'
import { SettingsOff } from './SettingsOff.tsx'

/** Whether this administrator could set something up here, and only the part "Changing settings" is missing. */
export const isWithoutSettings = (area: AreaOfMe): boolean => !isHere({ feature: 'settings' }, area) && maySee({ needs: 'settings.set' }, area.roles)

/**
 * Why a page has no button with which something is set up: the part of the page is on, and "Changing settings" is not. Each part is turned on alone, so an
 * administrator comes here first. Nothing for somebody who could change nothing anyway, and nothing where the pages may change settings.
 */
export function NoSettingsHere({ area }: { area: AreaOfMe }) {
  if (!isWithoutSettings(area)) return null
  return (
    <Notice data-settings-off="">
      <SettingsOff area={area} says="settingsOff.why" />
    </Notice>
  )
}
