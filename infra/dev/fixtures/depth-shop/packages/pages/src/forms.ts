/** What a person typed into a form, by the names of its fields. */
export async function typed(request: Request): Promise<Record<string, string>> {
  const form = new URLSearchParams(await request.text())
  return Object.fromEntries(form)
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
