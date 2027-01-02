/**
 * Where SharePoint and Google Drive say that something was changed (KNW-7, #2161), so that a source of a knowledge base reads it within minutes. One address for each of them and for all areas:
 * whoever opens it to the internet opens nothing else. Nothing in a notice is believed. It only brings the next question to the system forward (`knowledge-sources/notice-door.ts`).
 */
import type { ChannelAsked, NoticeResult } from '@nexgile/agent-runtime/knowledge-sources'
import { NOTICES_AT } from '@nexgile/agent-runtime/knowledge-sources'
import { z } from 'zod'
import { MAX_BODY } from '../http/body.ts'
import { HttpError } from '../http/errors.ts'
import { route } from '../http/routes.ts'

/** The same words, whether there is no such area, no such address or the wrong proof. */
const notProven = (): HttpError => new HttpError('not_signed_in', 'Nobody here has asked for notices to this address, or the notice does not bring the proof that was given with the question.')
const Asked = z.object({
  /** Both stand in the address that the Runtime gave the system. They find the question for notices, and prove nothing. */
  area: z.string().max(100).optional(),
  channel: z.string().max(100).optional(),
})
const why = 'each notice brings the proof that this Runtime gave the system for it, and that is checked before anything is done'
const ofChannel = ({ area, channel }: z.output<typeof Asked>): ChannelAsked => ({ area: area ?? null, channel: channel ?? null })
function taken(result: NoticeResult, status: number): Response {
  if (result === 'not_proven') throw notProven()
  if (result === 'not_json') throw new HttpError('bad_request', 'The body of the notice is not JSON in UTF-8.')
  return new Response(null, { status })
}

export const noticeRoutes = [
  route({
    id: 'notices.sharepoint',
    method: 'POST',
    path: NOTICES_AT.sharepoint,
    who: { kind: 'anyone', why },
    summary: 'Takes what Microsoft Graph says about a change in SharePoint, so that the sources of knowledge bases there ask at once what is new. The Runtime gives Microsoft this address by itself.',
    // Microsoft asks a new address with it whether somebody is there, and wants it back as a text
    query: Asked.extend({ validationToken: z.string().min(1).max(4_000).optional() }),
    file: { type: ['application/json', 'text/plain'], anyTypeHere: () => true, max: MAX_BODY },
    answer: { own: 'The question whether somebody is there is answered with its own text.', type: 'text/plain', status: 200, or: { 202: 'The notice is taken.' } },
    errors: ['not_signed_in'],
    async handle({ runtime, query: { validationToken, ...asked }, file }) {
      if (validationToken === undefined) return taken(await runtime.notices.takeMicrosoft(ofChannel(asked), file), 202)
      const word = await runtime.notices.answerTo(ofChannel(asked), validationToken)
      if (word === null) throw notProven()
      return new Response(word, { headers: { 'content-type': 'text/plain; charset=utf-8' } })
    },
  }),
  route({
    id: 'notices.drive',
    method: 'POST',
    path: NOTICES_AT.google_drive,
    who: { kind: 'anyone', why },
    summary: 'Takes what Google says about a change in Google Drive, so that the sources of knowledge bases there ask at once what is new. Everything stands in the headers `X-Goog-…`. The Runtime gives Google this address by itself.',
    query: Asked,
    // there is no body, and what somebody puts into it is not read
    file: { type: ['application/json', 'text/plain'], anyTypeHere: () => true, max: MAX_BODY },
    answer: { own: 'The notice is taken.', status: 204 },
    errors: ['not_signed_in'],
    handle: async ({ runtime, query, request: { headers } }) => taken(await runtime.notices.takeGoogle(ofChannel(query), (name) => headers.get(name)), 204),
  }),
]
