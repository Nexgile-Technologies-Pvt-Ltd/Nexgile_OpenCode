/**
 * A page of the Console that broke in somebody's browser. Nobody else knows of it: no request has failed. So the browser says where, the log gets one
 * line, and the person reads the number of that line and can send it along (docs/agents/log.md#from-a-number-to-the-line).
 */
import { z } from 'zod'
import { HttpError } from '../http/errors.ts'
import { route } from '../http/routes.ts'

/** The families of browsers that the Console is for, the one that calls itself by the name of another first. */
const BROWSERS: ReadonlyArray<[string, RegExp]> = [
  ['Edge', /\bEdgA?(?:iOS)?\/(\d{1,4})/],
  ['Firefox', /\b(?:Firefox|FxiOS)\/(\d{1,4})/],
  ['Chrome', /\b(?:Chrome|CriOS)\/(\d{1,4})/],
  ['Safari', /\bVersion\/(\d{1,4}(?:\.\d{1,3})?)\S* (?:Mobile\/\S+ )?Safari\//],
]
/** `Safari 18.1`, or null: another one. The rest of what a browser says of itself is not kept. */
export function browserOf(agent: string | null): string | null {
  for (const [name, pattern] of BROWSERS) {
    const version = pattern.exec(agent ?? '')?.[1]
    if (version !== undefined) return `${name} ${version}`
  }
  return null
}

const Broken = z.strictObject({
  /** The page as the Console calls it, such as `runs`. Never its address, which has names and ids in it. */
  page: z.string().regex(/^[a-z][a-z0-9/_-]{0,79}$/),
  /** The kind of the mistake, such as `TypeError`. Never its words: they can quote what stands on the page. */
  error: z.string().regex(/^[A-Za-z]{1,60}$/),
  /** The place in the files of the Console, such as `RunPage-BxK2.js:1:20345`, and up to two behind a `<` from where it was called. Null: the browser does not say it. */
  at: z.string().max(400).regex(/^[\w.-]+\.js:\d{1,7}:\d{1,9}(?: < [\w.-]+\.js:\d{1,7}:\d{1,9}){0,2}$/).nullable(),
  /** The version of the Console that this browser has. */
  build: z.string().regex(/^[\w.+-]{1,80}$/).nullable(),
  /** False: the page still stands, and something in it did nothing. */
  isGone: z.boolean(),
})

export const brokenPageRoutes = [
  route({
    id: 'broken_pages.tell',
    method: 'POST',
    path: '/api/v1/broken-pages',
    who: { kind: 'signed_in', people: true },
    summary: 'Says that a page of the Console broke in your browser. The log gets it without any words of the page, and the answer has the number under which it stands there.',
    body: Broken,
    example: { body: { page: 'runs', error: 'TypeError', at: 'RunPage-BxK2.js:1:20345', build: '1.4.0', isGone: true } },
    answer: z.object({ number: z.string() }),
    handle: async ({ runtime, request, requestId, caller, body: { page, error, at, build, isGone } }) => {
      if (caller.kind !== 'person') throw new HttpError('forbidden', 'Only the Console says this, for a person.')
      const browser = browserOf(request.headers.get('user-agent'))
      runtime.log.error('page_broke', { request: requestId, page, error, ...(at !== null && { at }), ...(build !== null && { build }), ...(browser !== null && { browser }), ...(!isGone && { stands: true }) })
      return { number: requestId }
    },
  }),
]
