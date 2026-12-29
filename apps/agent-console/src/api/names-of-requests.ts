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
