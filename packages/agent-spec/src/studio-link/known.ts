import { z } from 'zod'

/** Reads a list and leaves out what this side does not understand, so that one entry of a newer program does not spoil the others. */
export const known = <T extends z.ZodType>(entry: T, max: number) =>
  z.array(z.unknown()).max(max).transform((list): Array<z.output<T>> => list.flatMap((one) => {
    const read = entry.safeParse(one)
    return read.success ? [read.data] : []
  }))
