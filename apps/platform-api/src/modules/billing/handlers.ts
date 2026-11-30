/**
 * The billing routes (PLT-16):
 *
 * POST /api/v1/webhooks/billing/:provider    billing.webhook    signed by the billing provider, verified on the raw body
 */
import type { ROUTES } from '@nexgile/platform-client'
import type { HandlerDef } from '../../http/bind-routes.ts'
import type { AppDeps } from '../../http/deps.ts'

type Routes = typeof ROUTES

export function billingHandlers(deps: AppDeps): {
  'billing.webhook': HandlerDef<Routes['billing.webhook']>
} {
  return {
    'billing.webhook': {
      // Anyone may call it: the provider's signature is checked on the raw bytes before anything is parsed.
      authz: async () => 'allow',
      rateLimit: { key: 'global', limit: 100, windowSeconds: 1 },
      audit: { none: 'the billing.apply job audits what it changes; refusals write billing.webhook_rejected' },
      async handle(ctx, { params, bodyStream }) {
        // 413 past 1 MiB comes from the capped stream (PLT-01); nothing is stored then.
        const raw = new Uint8Array(await new Response(bodyStream ?? null).arrayBuffer())
        await deps.billing.receiveWebhook(params.provider, raw, ctx.headers, { log: ctx.log, ip: ctx.clientIp, requestId: ctx.requestId })
        return {}
      },
    },
  }
}
