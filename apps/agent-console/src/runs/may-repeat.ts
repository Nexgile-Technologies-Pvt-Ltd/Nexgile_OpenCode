import { isHere, maySee, type AreaOfMe } from '../pages/index.ts'

/** Whether this person repeats runs in the area: the same who let a failed step go again, where the part `flows` is on. */
export const mayRepeat = (area: AreaOfMe): boolean => isHere({ feature: 'flows' }, area) && maySee({ needs: 'runs.repeat' }, area.roles)
