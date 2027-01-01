/**
 * The routes that a Runtime in a customer's network calls (STU-12). Nobody is signed in: the first takes a one-time code, and each of the
 * others is signed with the Runtime's own key.
 *
 * Only the addresses and the sizes stand here. What is said there is `@nexgile/agent-spec/studio-link`, which the Runtime reads too: it may
 * not use this package, and this package does not know the format of agents. So the bodies come as bytes, and platform-api reads them
 * with those schemas (apps/platform-api/src/studio/runtimes/link-routes.ts).
 *
 * An id begins with `studioLink.` and not with `studio.`: the flag `studio.enabled` is asked for the organisation of the Runtime, which
 * is known only when the signature was checked.
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { Id } from './common.ts'

const JSON_BODY = ['application/json']
/** Read with the schemas of `@nexgile/agent-spec/studio-link`. */
const Message = z.record(z.string(), z.unknown())
const PACKAGE = { kind: 'stream', contentTypes: ['application/octet-stream'] } as const
const signed = { auth: 'webhook', scope: 'none' } as const
const MiB = 1024 * 1024

export const STUDIO_LINK_ROUTES = {
  'studioLink.pair': defineRoute({
    id: 'studioLink.pair', method: 'POST', path: '/api/v1/studio-link/pair', response: Message, rawBody: { contentTypes: JSON_BODY, timeoutSeconds: 30 }, maxBodyBytes: 4096, auth: 'public', scope: 'none',
  }),
  'studioLink.ask': defineRoute({ id: 'studioLink.ask', method: 'POST', path: '/api/v1/studio-link/ask', response: Message, rawBody: { contentTypes: JSON_BODY, timeoutSeconds: 45 }, maxBodyBytes: MiB, ...signed }),
  'studioLink.numbers': defineRoute({ id: 'studioLink.numbers', method: 'POST', path: '/api/v1/studio-link/numbers', response: Message, rawBody: { contentTypes: JSON_BODY, timeoutSeconds: 60 }, maxBodyBytes: MiB, ...signed }),
  'studioLink.agents': defineRoute({ id: 'studioLink.agents', method: 'POST', path: '/api/v1/studio-link/agents', response: Message, rawBody: { contentTypes: JSON_BODY, timeoutSeconds: 60 }, maxBodyBytes: 2 * MiB, ...signed }),
  'studioLink.use': defineRoute({ id: 'studioLink.use', method: 'POST', path: '/api/v1/studio-link/use', response: Message, rawBody: { contentTypes: JSON_BODY, timeoutSeconds: 60 }, maxBodyBytes: 16 * MiB, ...signed }),
  'studioLink.sources': defineRoute({ id: 'studioLink.sources', method: 'POST', path: '/api/v1/studio-link/sources', response: Message, rawBody: { contentTypes: JSON_BODY, timeoutSeconds: 30 }, maxBodyBytes: 2 * MiB, ...signed }),
  'studioLink.sourceTables': defineRoute({ id: 'studioLink.sourceTables', method: 'POST', path: '/api/v1/studio-link/source-tables', response: Message, rawBody: { contentTypes: JSON_BODY, timeoutSeconds: 60 }, maxBodyBytes: 8 * MiB, ...signed }),
  'studioLink.now': defineRoute({ id: 'studioLink.now', method: 'POST', path: '/api/v1/studio-link/now', response: Message, rawBody: { contentTypes: JSON_BODY, timeoutSeconds: 30 }, maxBodyBytes: 2 * MiB, ...signed }),
  'studioLink.proofs': defineRoute({ id: 'studioLink.proofs', method: 'POST', path: '/api/v1/studio-link/proofs', response: Message, rawBody: { contentTypes: JSON_BODY, timeoutSeconds: 60 }, maxBodyBytes: 2 * MiB, ...signed }),
  'studioLink.cases': defineRoute({ id: 'studioLink.cases', method: 'POST', path: '/api/v1/studio-link/cases', response: Message, rawBody: { contentTypes: JSON_BODY, timeoutSeconds: 60 }, maxBodyBytes: 3 * MiB, ...signed }),
  /** A part of a set has up to 4 MB of tests, and JSON writes some of their signs with more bytes. */
  'studioLink.caseSets': defineRoute({ id: 'studioLink.caseSets', method: 'POST', path: '/api/v1/studio-link/case-sets', response: Message, rawBody: { contentTypes: JSON_BODY, timeoutSeconds: 60 }, maxBodyBytes: 8 * MiB, ...signed }),
  'studioLink.tests': defineRoute({ id: 'studioLink.tests', method: 'POST', path: '/api/v1/studio-link/tests', response: Message, rawBody: { contentTypes: JSON_BODY, timeoutSeconds: 30 }, maxBodyBytes: 4096, ...signed }),
  'studioLink.release': defineRoute({ id: 'studioLink.release', method: 'GET', path: '/api/v1/studio-link/releases/:digest', params: z.strictObject({ digest: z.string().regex(/^[0-9a-f]{64}$/) }), response: PACKAGE, ...signed }),
  'studioLink.contentRules': defineRoute({ id: 'studioLink.contentRules', method: 'GET', path: '/api/v1/studio-link/content-rules/:digest', params: z.strictObject({ digest: z.string().regex(/^[0-9a-f]{64}$/) }), response: PACKAGE, ...signed }),
  'studioLink.mailDesign': defineRoute({ id: 'studioLink.mailDesign', method: 'GET', path: '/api/v1/studio-link/mail-designs/:digest', params: z.strictObject({ digest: z.string().regex(/^[0-9a-f]{64}$/) }), response: PACKAGE, ...signed }),
  'studioLink.package': defineRoute({ id: 'studioLink.package', method: 'GET', path: '/api/v1/studio-link/orders/:orderId/package', params: z.strictObject({ orderId: Id }), response: PACKAGE, ...signed }),
  'studioLink.file': defineRoute({ id: 'studioLink.file', method: 'GET', path: '/api/v1/studio-link/orders/:orderId/files/:fileId', params: z.strictObject({ orderId: Id, fileId: Id }), response: PACKAGE, ...signed }),
  'studioLink.progress': defineRoute({
    id: 'studioLink.progress', method: 'POST', path: '/api/v1/studio-link/orders/:orderId/progress', params: z.strictObject({ orderId: Id }), response: Message, rawBody: { contentTypes: JSON_BODY, timeoutSeconds: 60 }, maxBodyBytes: 9 * MiB, ...signed,
  }),
  'studioLink.answer': defineRoute({
    id: 'studioLink.answer', method: 'POST', path: '/api/v1/studio-link/orders/:orderId/answer', params: z.strictObject({ orderId: Id }), response: Message, rawBody: { contentTypes: JSON_BODY, timeoutSeconds: 120 }, maxBodyBytes: 16 * MiB, ...signed,
  }),
} as const
