/**
 * What visitors write about an app (SHW-2, docs/cloud/previews.md): the card at the corner of the app's page, and the way of its words to the app's chat.
 *
 * - **An address of its own**, `https://comment.<preview domain>/<name>`, so that the app cannot read what somebody types, and cannot send in their name.
 *   The way there begins at the preview itself (`/.nexgile/comment`), because only there the visitor has a pass. A browser follows it for a frame alone,
 *   and gives the token at its end to nobody but the frame.
 * - **Who may write:** a person who may open the preview, asked again with each comment. Whoever came with the password has no name here and writes
 *   nothing.
 * - **What it is for the chat:** words from outside. They ask for work, and approve, unlock and change nothing (`packages/shared/src/threads/outside.ts`).
 *   The place and the picture come from the app's page, so they are data.
 */
import { createLocalJWKSet, jwtVerify } from 'jose'
import { z } from 'zod'
import { PREVIEW_COMMENT_CHARS, PREVIEW_PICTURE_BYTES, PreviewCommentArgs, PreviewCommentResult } from '@nexgile/platform-client/internal'
import { type AppLanguageCode, PREVIEW_NAME } from '@nexgile/platform-client'
import { isCommentRecorded } from '../../audit/recorded.ts'
import { knownLanguage } from '../../languages/index.ts'
import { wordsIn } from '../../languages/texts.ts'
import { readBodyCapped } from '../../http/middleware/body-limit.ts'
import { ApiError } from '../../http/errors.ts'
import { RunnerCallError } from '../runners/call-runner.ts'
import { WorkspaceUnavailableError } from '../runners/errors.ts'
import { wordsFor } from './bar.ts'
import commentScript from './browser/comment.js' with { type: 'text' }
import type { DoorMeta, PreviewsDoor, Visitor } from './door.ts'
import { escapeHtml } from './page-html.ts'
import { PREVIEW_PATHS } from './service.ts'
import { COMMENT_HOST, previewOrigin } from './settings.ts'

export const COMMENT_TOKEN_TYP = 'nexgile-preview-comment+jwt'
export const COMMENT_TOKEN_SECONDS = 600
/** One person at one preview. Each comment is work that costs money. */
export const COMMENTS = { limit: 20, windowSeconds: 3_600 }
const BODY_BYTES = Math.ceil(PREVIEW_PICTURE_BYTES / 3) * 4 + 64 * 1024
const SEND_MS = 30_000
const SCRIPT = `${PREVIEW_PATHS}/comment.js`

const Claims = z.object({ sub: z.string().regex(PREVIEW_NAME), pass: z.string().regex(/^[A-Za-z0-9_-]{43}$/) })
const Body = z.strictObject({ id: z.uuid(), text: z.string().trim().min(1).max(PREVIEW_COMMENT_CHARS), place: PreviewCommentArgs.shape.place, picture: PreviewCommentArgs.shape.picture })

/** The texts that `comment.js` puts into the card. */
const SCRIPT_WORDS = {
  sendChat: 'web.preview.comment.sendChat', sendThread: 'web.preview.comment.sendThread', sending: 'web.preview.comment.sending', again: 'web.preview.comment.again',
  about: 'web.preview.comment.about', aboutElement: 'web.preview.comment.aboutElement', aboutWhole: 'web.preview.comment.aboutWhole',
  withPlace: 'web.preview.comment.withPlace', withPicture: 'web.preview.comment.withPicture', empty: 'web.preview.comment.empty',
  noLine: 'web.preview.comment.noLine', failed: 'web.preview.comment.failed', signedOut: 'web.preview.comment.signedOut', signIn: 'web.preview.comment.signIn', starts: 'web.preview.comment.startsSoon',
  waitsChat: 'web.preview.comment.waitsChat', waitsThread: 'web.preview.comment.waitsThread', inChat: 'web.preview.comment.inChat', inThread: 'web.preview.comment.inThread',
} as const

const STYLE = `
:root{color-scheme:light dark}*{box-sizing:border-box}[hidden]{display:none!important}
body{margin:0;padding:14px 16px;font:14px/1.45 system-ui,-apple-system,"Segoe UI",sans-serif;color:light-dark(#17211f,#e6efed);background:light-dark(#fff,#17201f)}
#who{margin:0 0 2px;font-weight:600;overflow-wrap:anywhere}#about{margin:0 0 8px;color:light-dark(#4d5b59,#a9b8b5);overflow-wrap:anywhere}
textarea{display:block;width:100%;min-height:74px;resize:vertical;font:inherit;color:inherit;background:light-dark(#fff,#0f1716);border:1px solid light-dark(#7b8987,#5f706d);border-radius:8px;padding:8px 10px}
#shot{display:block;width:100%;max-height:120px;object-fit:cover;object-position:top;border:1px solid light-dark(#cfd8da,#3a4a4b);border-radius:8px;margin:8px 0 0}
#pictured{display:flex;gap:8px;align-items:center;margin:8px 0 0;min-height:24px}input{width:18px;height:18px;margin:0}
.row{display:flex;flex-wrap:wrap;gap:6px 10px;align-items:center;margin-top:10px}#hint{color:light-dark(#4d5b59,#a9b8b5);font-size:12px;flex:1 1 6rem}
button{font:inherit;min-height:32px;padding:4px 14px;border-radius:8px;border:1px solid light-dark(#7b8987,#5f706d);background:light-dark(#fff,#0f1716);color:inherit;cursor:pointer}
#send{background:light-dark(#00796b,#7fdcd0);border-color:transparent;color:light-dark(#fff,#06211e);font-weight:600}#send[aria-disabled]{opacity:.75;cursor:default}
:is(button,textarea,input,a):focus-visible{outline:2px solid light-dark(#00695f,#7fdcd0);outline-offset:2px}a{color:light-dark(#00695f,#7fdcd0)}
#said{margin:10px 0 0;overflow-wrap:anywhere}.sent #writing{display:none}form:not(.sent) #close{display:none}.sent #close{margin-top:10px}
@media (pointer:coarse){button{min-height:44px}textarea{font-size:16px}}`

const hash = (text: string): string => `'sha256-${new Bun.CryptoHasher('sha256').update(text).digest('base64')}'`

const json = (status: number, body: unknown): Response => Response.json(body, { status, headers: { 'cache-control': 'no-store', 'referrer-policy': 'no-referrer', 'x-content-type-options': 'nosniff' } })
const refuse = (status: number, code: string, message: string): Response => json(status, { error: { code, message } })

export class PreviewComments {
  readonly origin: string

  constructor(private readonly door: PreviewsDoor) {
    this.origin = previewOrigin(door.o.previews, COMMENT_HOST)
  }

  /** From the preview's own address to the frame's, with a token for this visitor. */
  async enter(request: Request, url: URL, name: string, pass: Uint8Array, visitor: Visitor): Promise<Response> {
    const { deps } = this.door.o
    if (!visitor.person || visitor.preview.sessionId === null) return refuse(403, 'no_comments', 'Only people who signed in write comments here.')
    const claims = { iss: deps.config.publicOrigin, aud: this.origin, sub: name, pass: Buffer.from(pass).toString('base64url'), name: visitor.person.name, to: visitor.preview.appOwner === visitor.preview.sessionId ? 'chat' : 'thread' }
    const token = await deps.keys.signing.sign(claims, { typ: COMMENT_TOKEN_TYP, maxLifetimeSeconds: COMMENT_TOKEN_SECONDS })
    return new Response(null, { status: 303, headers: { location: `${this.origin}/${name}?lang=${this.door.languageOf(request, visitor)}#${token}${url.searchParams.has('renew') ? '&renew=1' : ''}`, 'cache-control': 'no-store', 'referrer-policy': 'no-referrer', 'cross-origin-resource-policy': 'same-origin' } })
  }

  /** Everything at the frame's own address. It says nothing about whether there is such a preview. */
  async answer(request: Request, url: URL, meta: DoorMeta): Promise<Response> {
    const wait = await this.door.lookUps(meta)
    if (wait !== null) return refuse(429, 'too_many_requests', 'This was asked too often. Try again in a minute.')
    if (request.method === 'GET' && url.pathname === SCRIPT) return new Response(commentScript, { headers: { 'content-type': 'text/javascript; charset=utf-8', 'cache-control': 'no-cache', 'cross-origin-resource-policy': 'same-origin', 'x-content-type-options': 'nosniff' } })
    const name = url.pathname.slice(1)
    if (!PREVIEW_NAME.test(name)) return refuse(404, 'not_found', 'There is nothing here.')
    if (request.method === 'GET') return this.page(name, knownLanguage(url.searchParams.get('lang')) ?? 'en')
    if (request.method === 'POST') return this.take(request, name, meta)
    return refuse(405, 'method_not_allowed', 'This cannot be asked here.')
  }

  private page(name: string, language: AppLanguageCode): Response {
    const { previews, deps } = this.door.o
    const origin = previewOrigin(previews, name)
    const about = { preview: { origin, signIn: `${deps.config.publicOrigin}/previews/${name}` }, most: PREVIEW_COMMENT_CHARS, bytes: PREVIEW_PICTURE_BYTES, words: wordsFor(language, SCRIPT_WORDS) }
    const t = wordsIn(language)
    const word = (key: string) => escapeHtml(t(key))
    const html = `<!doctype html>
<html lang="${language}" data-nexgile="${escapeHtml(JSON.stringify(about))}">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex"><title>${word('web.preview.comment.title')}</title><style>${STYLE}</style></head>
<body><form id="form" novalidate><p id="who"></p><div id="writing"><p id="about"></p>
<textarea id="text" aria-label="${word('web.preview.comment.title')}" aria-describedby="about said" placeholder="${word('web.preview.comment.placeholder')}"></textarea>
<label id="pictured" hidden><input type="checkbox" id="with-picture"> ${word('web.preview.comment.picture')}</label><img id="shot" alt="${word('web.preview.comment.pictureAlt')}" hidden>
<div class="row"><button id="send">${word('web.preview.comment.sendThread')}</button><button type="button" id="cancel">${word('common.cancel')}</button><span id="hint">${word('web.preview.comment.withPlace')}</span></div></div>
<p id="said" role="status" hidden></p><button type="button" id="close">${word('common.close')}</button></form><script src="${SCRIPT}"></script></body>
</html>
`
    return new Response(html, { headers: {
      'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'referrer-policy': 'no-referrer', 'x-content-type-options': 'nosniff', 'origin-agent-cluster': '?1',
      // An app that isolates its page takes only frames that say this
      'cross-origin-embedder-policy': 'require-corp', 'cross-origin-resource-policy': 'cross-origin',
      'permissions-policy': 'camera=(), microphone=(), geolocation=(), clipboard-read=()',
      'content-security-policy': `default-src 'none'; script-src 'self'; style-src ${hash(STYLE)}; img-src data:; connect-src 'self'; form-action 'none'; base-uri 'none'; frame-ancestors ${origin}`,
    } })
  }

  private async take(request: Request, name: string, meta: DoorMeta): Promise<Response> {
    const { deps } = this.door.o
    if (request.headers.get('origin') !== this.origin) return refuse(403, 'from_elsewhere', 'This came from another address.')
    const visitor = await this.visitorOf(request, name, meta)
    if (!visitor?.person) return refuse(401, 'not_signed_in', 'You are signed out, or this preview ended.')
    let body: z.infer<typeof Body>
    try {
      const read = Body.safeParse(JSON.parse(new TextDecoder().decode(await readBodyCapped(request, BODY_BYTES)) || 'null'))
      if (!read.success) {
        const { path, message } = read.error.issues[0]!
        return refuse(422, 'validation_failed', `${path.length > 0 ? path.join('.') : 'The body'}: ${message}`)
      }
      body = read.data
    } catch (err) {
      if (err instanceof ApiError && err.status === 413) return refuse(413, 'too_large', 'The picture is too large.')
      return refuse(400, 'bad_request', 'The body is not JSON.')
    }
    const { preview, person, orgId } = visitor
    const t = wordsIn(this.door.languageOf(request, visitor))
    if (preview.sessionId === null) return refuse(409, 'no_chat', t('web.preview.comment.refused.noChat'))
    const { allowed, resetAt } = await deps.rateLimitStore.hit(`previews:comments:${preview.id}:${person.id}`, COMMENTS.limit, COMMENTS.windowSeconds)
    if (!allowed) return refuse(429, 'too_many_comments', t('web.preview.comment.refused.tooMany', { most: String(COMMENTS.limit), count: Math.max(1, Math.ceil((resetAt - deps.now()) / 60_000)) }))
    let said: PreviewCommentResult
    try {
      const args: PreviewCommentArgs = { port: preview.port, owner: preview.appOwner, chat: preview.sessionId, id: body.id, by: person, text: body.text, place: body.place, picture: body.picture }
      said = PreviewCommentResult.parse(await deps.runnerCalls.callRunner({ orgId, workspaceId: preview.workspaceId }, 'previews:comment', [args], { service: 'previews', actingFor: { userId: person.id }, timeoutMs: SEND_MS, wake: false }))
    } catch (err) {
      if (!(err instanceof RunnerCallError)) throw err
      return this.later(visitor, err, meta, t)
    }
    if (said.state === 'sent' || said.state === 'queued') {
      // Also when the chat had it before: the copy of the platform that brought it there may have ended before it wrote this
      await deps.db.withOrg(orgId, async (tx) => {
        await tx.named('previews.comment_lock')`select pg_advisory_xact_lock(hashtextextended(${`preview_comment:${body.id}`}, 0))`
        if (await isCommentRecorded(tx, preview.id, body.id)) return
        await deps.auditSink.record({
          orgId, actor: { type: 'user', id: person.id }, action: 'preview.commented', target: { type: 'preview', id: preview.id }, outcome: 'success',
          details: { workspace_id: preview.workspaceId, comment_id: body.id, with_picture: body.picture !== null }, requestId: meta.requestId, ip: meta.clientIp, userAgent: request.headers.get('user-agent')?.slice(0, 512) ?? null,
        }, tx)
      }, { userId: person.id, name: 'previews.commented' })
    }
    switch (said.state) {
      case 'sent': case 'queued': return json(200, { state: said.state })
      case 'closed': return refuse(409, 'thread_closed', t('web.preview.comment.refused.closed'))
      case 'gone': return refuse(409, 'chat_gone', t('web.preview.comment.refused.gone'))
      case 'busy': return refuse(503, 'busy', t('web.preview.comment.refused.busy'))
      case 'not_now': return refuse(503, 'not_now', t('web.preview.comment.refused.notNow'))
    }
  }

  /** The workspace does not answer. When it sleeps it wakes up, and the frame sends the same comment again. */
  private async later({ orgId, preview, person, ownerName }: Visitor, err: RunnerCallError, meta: DoorMeta, t: ReturnType<typeof wordsIn>): Promise<Response> {
    const { deps } = this.door.o
    deps.logger.info('A comment on a preview did not reach its workspace', { event: 'preview_comment_later', preview_id: preview.id, org_id: orgId, workspace_id: preview.workspaceId, request_id: meta.requestId, reason: err.reason, detail: err.detail })
    if ((await deps.runners.runningEndpoint(orgId, preview.workspaceId)) !== null) return refuse(502, 'no_answer', t('web.preview.comment.refused.noAnswer'))
    try {
      await deps.runners.wake(orgId, preview.workspaceId, 'connect', { actor: { type: 'user', id: person!.id } })
    } catch (failed) {
      if (!(failed instanceof WorkspaceUnavailableError)) throw failed
      return refuse(503, 'cannot_wake', t('web.preview.comment.refused.cannotWake', { name: ownerName ?? t('web.preview.door.owner') }))
    }
    return refuse(503, 'workspace_starting', t('web.preview.comment.starts'))
  }

  /** The pass behind the token is asked again: whoever may not open the preview any more writes nothing. */
  private async visitorOf(request: Request, name: string, meta: DoorMeta): Promise<Visitor | null> {
    const { deps } = this.door.o
    const token = /^Bearer ([\w.-]{1,4096})$/.exec(request.headers.get('authorization') ?? '')?.[1]
    if (!token) return null
    const claims = await jwtVerify(token, createLocalJWKSet(await deps.keys.signing.jwks()), { issuer: deps.config.publicOrigin, audience: this.origin, typ: COMMENT_TOKEN_TYP, algorithms: ['EdDSA'], currentDate: new Date(deps.now()) }).then(({ payload }) => Claims.safeParse(payload).data, () => undefined)
    return claims?.sub === name ? this.door.visitorOfHash(name, Buffer.from(claims.pass, 'base64url'), this.door.from(request, meta)) : null
  }
}
