/** Apart from `severity.ts`, which pages load too. */
import { z } from 'zod'
import { FOLLOWS, SEVERITIES } from './severity.ts'

export const SeveritySchema = z.enum(SEVERITIES)
export const FollowSchema = z.enum(FOLLOWS)
