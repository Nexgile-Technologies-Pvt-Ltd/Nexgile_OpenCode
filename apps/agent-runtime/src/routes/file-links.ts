/** A link that opens one file for a short time (FIL-5, docs/agents/files.md#links-to-a-file), for a system that takes no bytes and fetches the file by itself. */
import { z } from 'zod'
import { LINKS_PATH } from '../files-part.ts'
import { HttpError } from '../http/errors.ts'
import { route } from '../http/routes.ts'
import { savedAs } from '../inbox/given-file.ts'
import { streamOf } from './files.ts'

const ADDRESS = /^([a-z][a-z0-9-]{0,62})\.([A-Za-z0-9_-]{1,100})$/

export const fileLinkRoutes = [
  route({
    id: 'file_links.open',
    method: 'GET',
    path: `${LINKS_PATH}/:address/:file`,
    who: { kind: 'anyone', why: 'the address is the proof: nobody can guess it, it holds for some minutes, opens one file and nothing else, and the area has to allow such links' },
    summary: 'The file behind a link that the Runtime has given to a system with a call. An area gives such links only when its settings say so.',
    params: z.object({ address: z.string(), file: z.string() }),
    anyText: 'an address that nobody has given is answered as one whose time is over',
    errors: ['not_found'],
    answer: { own: 'The bytes of the file, with its type, its name in `Content-Disposition` and its SHA-256 in `Repr-Digest`', type: '*/*' },
    async handle({ runtime, request, params }) {
      const [, area, token] = ADDRESS.exec(params.address) ?? []
      const isLook = request.method === 'HEAD'
      const file = area === undefined || token === undefined || !runtime.settings.areas.some(({ id }) => id === area) ? null : await runtime.fileLinks.open(area, token, { isLook })
      const headers = file && { ...savedAs(file.name), 'content-type': file.mediaType, 'repr-digest': `sha-256=:${Buffer.from(file.digest, 'hex').toString('base64')}:` }
      if (file && isLook) return new Response(null, { headers: { ...headers, 'content-length': String(file.size) } })
      const body = file === null ? null : await streamOf(file.read(request.signal))
      if (file === null || body === null) {
        if (file) runtime.log.error('given_file_lost', { area: area!, file: file.id })
        throw new HttpError('not_found', 'There is no file here. The time of the link may be over.')
      }
      runtime.log.info('file_link_opened', { area: area!, file: file.id })
      return new Response(body, { headers: headers! })
    },
  }),
]
