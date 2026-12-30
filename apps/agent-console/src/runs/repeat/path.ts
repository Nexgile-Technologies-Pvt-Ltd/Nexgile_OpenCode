import { areaPath } from '../../state/address.ts'

/** The address of the page that says what a repeat would do, before anybody decides. */
export const repeatPath = (area: string, run: string, key: string): string => `${areaPath(area, 'runs', run, 'repeat')}?step=${encodeURIComponent(key)}`
