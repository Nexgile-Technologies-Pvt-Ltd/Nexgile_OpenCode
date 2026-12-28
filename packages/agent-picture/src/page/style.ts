import type { Box } from '../arrange.ts'
import { rem } from '../view-model.ts'

export const boxStyle = ({ x, y, width, height }: Box) => ({ left: rem(x), top: rem(y), width: rem(width), height: rem(height) })
/** Cuts what is longer than its room. The number of lines is the one that the arrangement counted with. */
export const clamp = (lines: number) => ({ display: '-webkit-box', WebkitBoxOrient: 'vertical', WebkitLineClamp: lines, overflow: 'hidden', overflowWrap: 'anywhere' }) as const
