/**
 * Names the requests of one page. The same request has the same name, so whoever sends it again after an answer that got lost starts
 * nothing twice. Other values are another request.
 */
export function namesOfRequests(): (body: unknown) => string {
  const names = new Map<string, string>()
  return (body) => {
    const text = JSON.stringify(body)
    // `crypto.randomUUID` is missing in a page that came without encryption
    const name = names.get(text) ?? Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) => byte.toString(16).padStart(2, '0')).join('')
    names.set(text, name)
    return name
  }
}

/** A new id for something that the page names itself, where the Runtime takes a UUID. Also in a page that came without encryption. */
export function newUuid(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16))
  bytes[6] = (bytes[6]! & 0x0f) | 0x40
  bytes[8] = (bytes[8]! & 0x3f) | 0x80
  const text = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('')
  return [text.slice(0, 8), text.slice(8, 12), text.slice(12, 16), text.slice(16, 20), text.slice(20)].join('-')
}
