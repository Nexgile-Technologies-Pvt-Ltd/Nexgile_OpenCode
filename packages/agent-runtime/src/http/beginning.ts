/**
 * The first bytes of an answer, `most` of them at the most. The rest is not read, and the line is let go. What a service outside says is read through this or a limit of
 * its own, and never with `text()` or `json()`: one that does not stop would fill the memory of the whole program within seconds.
 */
export async function beginningOf(response: Response, most: number): Promise<{ bytes: Uint8Array<ArrayBuffer>; isWhole: boolean }> {
  const parts: Uint8Array[] = []
  let size = 0
  for await (const part of (response.body ?? []) as AsyncIterable<Uint8Array>) {
    parts.push(part)
    size += part.length
    // leaving the loop cancels the rest
    if (size > most) break
  }
  return { bytes: new Uint8Array(Buffer.concat(parts).subarray(0, most)), isWhole: size <= most }
}

/** The whole answer as a text. Rejects with `TooLong` when it has more than `most` bytes. */
export async function wholeText(response: Response, most: number): Promise<string> {
  const { bytes, isWhole } = await beginningOf(response, most)
  if (!isWhole) throw new TooLong(most)
  return new TextDecoder().decode(bytes)
}

export class TooLong extends Error {
  constructor(most: number) {
    super(`The answer has more than ${most} bytes.`)
    this.name = 'TooLong'
  }
}
