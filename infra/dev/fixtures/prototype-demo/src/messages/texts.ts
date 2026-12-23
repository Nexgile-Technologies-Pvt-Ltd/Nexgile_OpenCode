/** The texts that were put together already: only so that the same one is not built twice. */
const built = new Map<string, string>()

export function readyText(name: string, bike: string, code: string): string {
  const key = `${name}/${bike}/${code}`
  const known = built.get(key)
  if (known) return known
  const text = `Hello ${name}, your ${bike} is ready. See the repair here: https://workshop.example/status/${code}`
  built.set(key, text)
  return text
}
