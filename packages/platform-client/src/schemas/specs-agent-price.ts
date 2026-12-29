/** What a question to an agent costs that starts with one press, in US dollars, as a range: said beside the press, before it. */
import { z } from 'zod'

export const AgentPrice = z.strictObject({ lowUsd: z.number().min(0), highUsd: z.number().min(0) })
export type AgentPrice = z.infer<typeof AgentPrice>
