/**
 * Sends a message with its picture (`POST /api/v1/feedback/<key>`, then `PUT` of the picture to the address in the answer;
 * docs/specs/feedback.md#from-your-own-application), and says in one word what came of it.
 *
 * No cookie goes along, and no address of the page beside the one in the message. The same message sent again has the
 * same `id`, so that a lost answer does not make two of it.
 */
export type Outcome = { is: 'sent' | 'half' | 'offline' | 'off' | 'email' } | { is: 'tooMany'; minutes: number }

export interface Sending {
  server: string
  form: string
  /** Exactly the text that "See it" shows. */
  body: string
  picture: Blob | null
  /** The address of our script. */
  script: string
}

/** Longer than this no answer comes any more. */
const PATIENCE = 60_000

async function ask(address: string, init: RequestInit): Promise<Response> {
  const stop = new AbortController()
  const timer = setTimeout(() => stop.abort(), PATIENCE)
  try {
    return await fetch(address, { credentials: 'omit', referrerPolicy: 'no-referrer', signal: stop.signal, ...init })
  } finally {
    clearTimeout(timer)
  }
}

/**
 * A key that is switched off or not for this address is answered without the lines that let a page read the answer, which
 * looks to the page like no connection. Our script, which every page may read, tells the two apart.
 */
async function isReachable(script: string): Promise<boolean> {
  try {
    return (await ask(script, { method: 'HEAD', cache: 'no-store' })).ok
  } catch {
    return false
  }
}

export async function sendMessage({ server, form, body, picture, script }: Sending): Promise<Outcome> {
  let answer: Response
  try {
    answer = await ask(`${server}/api/v1/feedback/${encodeURIComponent(form)}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body })
  } catch {
    return { is: (await isReachable(script)) ? 'off' : 'offline' }
  }
  if (answer.status === 429) return { is: 'tooMany', minutes: Math.max(1, Math.ceil((Number(answer.headers.get('Retry-After')) || 60) / 60)) }
  if (!answer.ok) {
    const problem = (await answer.json().catch(() => null)) as { error?: { details?: { field?: string } } } | null
    return { is: problem?.error?.details?.field === 'body.email' ? 'email' : 'off' }
  }
  if (!picture) return { is: 'sent' }
  try {
    const { picture: place } = (await answer.json()) as { picture: { url: string; method: string; contentType: string } | null }
    // no place: the picture came with an earlier try, or the project takes no more today
    if (!place) return { is: 'sent' }
    const sent = await ask(place.url, { method: place.method, headers: { 'Content-Type': place.contentType }, body: picture })
    return { is: sent.ok ? 'sent' : 'half' }
  } catch {
    return { is: 'half' }
  }
}
