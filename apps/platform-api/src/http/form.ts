/**
 * The body of a route with `form` (OPN-1): the fields of a form (`multipart/form-data`), all of them texts, and the bytes of its one file.
 * What cannot be read, comes twice or is in the wrong kind of field is refused with the name of the field.
 */
import { ApiError } from './errors.ts'

export interface Form {
  fields: Record<string, string>
  file: Uint8Array
}

const refuse = (field: string, message: string): ApiError => new ApiError('validation_failed', undefined, { details: [{ path: `body.${field.slice(0, 64)}`, message }] })

/** `contentType`: the header as it came, with the boundary. `name`: the field with the file. */
export async function readForm(body: Uint8Array, contentType: string, name: string): Promise<Form> {
  if (body.byteLength === 0) throw refuse(name, 'The file is missing.')
  const read = () => new Response(body as Uint8Array<ArrayBuffer>, { headers: { 'Content-Type': contentType } }).formData()
  const form = await read().catch(() => {
    throw new ApiError('bad_request', 'The request body is not a form that can be read (multipart/form-data).')
  })
  const fields: Record<string, string> = {}
  let file: Uint8Array | undefined
  for (const field of new Set(form.keys())) {
    const [value, ...more] = form.getAll(field)
    if (more.length > 0) throw refuse(field, 'This field is there more than once.')
    if (field === name) {
      if (typeof value === 'string') throw refuse(name, `This field takes a file, not a text. With curl: -F ${name}=@<file>.`)
      file = await value!.bytes()
    } else {
      if (typeof value !== 'string') throw refuse(field, 'This field takes a text, not a file.')
      if (value.includes('\ufffd') || value.includes('\0')) throw refuse(field, 'This is not a text in UTF-8.')
      Object.defineProperty(fields, field, { value, enumerable: true, configurable: true, writable: true })
    }
  }
  if (file === undefined) throw refuse(name, 'The file is missing.')
  return { fields, file }
}
