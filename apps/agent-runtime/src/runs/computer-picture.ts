/** A picture of what a computer of a run has shown (SBX-4), as the record and the inbox name it. */
import { z } from 'zod'

export const ComputerPictureView = z.object({
  /** Where the picture is: `/computers/pictures/<digest>` of the run. */
  digest: z.string(),
  bytes: z.int(),
  width: z.int(),
  height: z.int(),
  /** What the agent works with there. */
  mark: z.object({ x: z.number(), y: z.number(), w: z.number(), h: z.number() }).nullable(),
  /** How many words are black in it, because the rules of the area hide them. */
  covered: z.int(),
})
