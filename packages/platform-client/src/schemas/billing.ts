/**
 * Billing (PLT-16, docs/cloud/billing.md): the provider's webhook.
 *
 * POST /api/v1/webhooks/billing/:provider    billing.webhook    signed by the billing provider (verified on the raw body)
 *
 * The provider is the deployment's `PLATFORM_BILLING_PROVIDER`; any other name, and every name while billing is off
 * (`none`), answers 404. A wrong signature, a timestamp more than 5 minutes off, or a signed body that is not an event
 * answers 400 with `details.reason`; a body over 1 MiB answers 413. An event id received before is acknowledged and
 * applied once.
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'

/** Largest billing webhook body. */
export const BILLING_WEBHOOK_MAX_BYTES = 1_048_576

export const BillingProviderParams = z.strictObject({ provider: z.string().max(40).regex(/^[a-z][a-z0-9_]{1,39}$/) })
export const BillingWebhookAnswer = z.strictObject({})

export const BILLING_ROUTES = {
  'billing.webhook': defineRoute({
    id: 'billing.webhook',
    method: 'POST',
    path: '/api/v1/webhooks/billing/:provider',
    params: BillingProviderParams,
    response: BillingWebhookAnswer,
    status: 200,
    idempotency: { refuse: 'the provider retries with the same event id, which the handler deduplicates; an Idempotency-Key adds nothing' },
    maxBodyBytes: BILLING_WEBHOOK_MAX_BYTES,
    rawBody: { contentTypes: ['application/json'], timeoutSeconds: 30 },
    auth: 'webhook',
    scope: 'none',
  }),
} as const
