/**
 * Stands in for Brackenpay on a developer's machine. It knows four cards, all of them published test numbers:
 * 4242 4242 4242 4242 and 4111 1111 1111 1111 are charged, 4000 0000 0000 0002 is refused, 4000 0000 0000 0119 gets no answer.
 */
const CARDS: Record<string, 'charged' | 'refused' | 'no answer'> = {
  '4242424242424242': 'charged',
  '4111111111111111': 'charged',
  '4000000000000002': 'refused',
  '4000000000000119': 'no answer',
}

export function madeUpBrackenpay(): { fetch(request: Request): Promise<Response>; charged: Map<string, number>; refunded: Map<string, number> } {
  const charged = new Map<string, number>()
  const refunded = new Map<string, number>()
  return {
    charged,
    refunded,
    async fetch(request) {
      const path = new URL(request.url).pathname
      if (path === '/healthz') return Response.json({ ok: true })
      const body = await request.json() as { number?: string; reference?: string; token?: string; amount?: number }
      if (path === '/cards') return body.number && CARDS[body.number] ? Response.json({ token: `card_${body.number}`, lastFour: body.number.slice(-4) }) : Response.json({ reason: 'unknown card' }, { status: 402 })
      const does = CARDS[(body.token ?? '').replace('card_', '')]
      if (path === '/refunds') {
        refunded.set(body.reference!, body.amount!)
        return Response.json({ ok: true })
      }
      if (does === 'no answer') return Response.json({ reason: 'busy' }, { status: 503 })
      if (does !== 'charged') return Response.json({ reason: 'The bank refused the card' }, { status: 402 })
      charged.set(body.reference!, body.amount!)
      return Response.json({ ok: true })
    },
  }
}

if (import.meta.main) Bun.serve({ port: Number(process.env.PORT), fetch: madeUpBrackenpay().fetch })
