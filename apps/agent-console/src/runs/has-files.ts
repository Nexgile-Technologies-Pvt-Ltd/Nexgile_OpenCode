import { type AreaOfMe, isHere } from '../pages/index.ts'

/** Files come in where they are switched on, and agents make them where code runs. */
export const hasFiles = (area: AreaOfMe): boolean => isHere({ feature: ['files', 'sealed_box', 'workbench'] }, area)
