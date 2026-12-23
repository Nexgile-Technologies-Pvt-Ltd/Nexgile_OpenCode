import type { RequirementSource } from '@nexgile/platform-client'

/** SGN-6: whether somebody has to decide on a source: its requirement has a newer version or was withdrawn. On its own: the marks in the text ask it too. */
export const sharedToCheck = ({ shared }: Pick<RequirementSource, 'shared'>): boolean => shared?.state === 'changed' || shared?.state === 'withdrawn'
