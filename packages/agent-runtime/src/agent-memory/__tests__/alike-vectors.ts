import vectors from './alike-vectors.json'

/** The vector of a text of `alike-set.ts` by the model on this machine, in 128 numbers. The likeness of two is at most 0.009 beside that of the 384 numbers of the model. */
export function vectorOfSet(text: string): Float32Array {
  const said = (vectors.vectors as Record<string, string>)[text]
  if (said === undefined) throw new Error(`no vector for: ${text}`)
  const numbers = new Int8Array(Uint8Array.fromBase64(said).buffer)
  const length = Math.hypot(...numbers)
  return Float32Array.from(numbers, (one) => one / length)
}
