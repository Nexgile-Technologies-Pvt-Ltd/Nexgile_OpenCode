const inAnAddress = async (file: File): Promise<string> => (file.size === 0 ? '' : `data:${file.type};base64,${Buffer.from(await file.arrayBuffer()).toString('base64')}`)

/** What a person typed into a form, by the names of its fields. A file comes as an address that holds all of it. */
export async function typed(request: Request): Promise<Record<string, string>> {
  if (!request.headers.get('content-type')?.startsWith('multipart/form-data')) return Object.fromEntries(new URLSearchParams(await request.text()))
  const fields = [...(await request.formData())]
  return Object.fromEntries(await Promise.all(fields.map(async ([name, value]) => [name, typeof value === 'string' ? value : await inAnAddress(value)])))
}

/** After a form the browser opens a page, so that "Reload" does not send the form again. */
export function goTo(path: string, message?: string, cookie?: string): Response {
  const to = message ? `${path}${path.includes('?') ? '&' : '?'}message=${encodeURIComponent(message)}` : path
  return new Response(null, { status: 303, headers: { location: to, ...(cookie ? { 'set-cookie': cookie } : {}) } })
}

export function cookiesOf(request: Request): Record<string, string> {
  const pairs = (request.headers.get('cookie') ?? '').split(';').map(c => c.trim().split('=') as [string, string])
  return Object.fromEntries(pairs.filter(([name, value]) => name && value))
}

export const cookie = (name: string, value: string, days: number): string => `${name}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${days * 86_400}`
