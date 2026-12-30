import { describe, expect, test } from 'bun:test'
import { ApiError } from '../errors.ts'
import { readForm } from '../form.ts'

const bodyOf = async (form: FormData): Promise<[Uint8Array, string]> => {
  const response = new Response(form)
  // Bun forgets the type once the body was read
  const type = response.headers.get('content-type')!
  return [new Uint8Array(await response.arrayBuffer()), type]
}
const of = (...fields: Array<[string, string | Uint8Array]>): FormData => {
  const form = new FormData()
  for (const [name, value] of fields) form.append(name, typeof value === 'string' ? value : new File([value as Uint8Array<ArrayBuffer>], 'a.tar.gz'))
  return form
}
const read = async (form: FormData) => readForm(...(await bodyOf(form)), 'package')
const refusal = async (asked: Promise<unknown>): Promise<unknown> => {
  const error = await asked.then(() => null, (reason: unknown) => reason)
  if (!(error instanceof ApiError)) throw error ?? new Error('it was taken')
  return [error.code, ...((error.details as Array<{ path: string }> | undefined) ?? []).map(({ path }) => path)]
}

describe('a form with one file', () => {
  test('gives the bytes of the file as they are, and the other fields as texts', async () => {
    const bytes = new Uint8Array([0, 13, 10, 45, 45, 255, 0])
    const { fields, file } = await read(of(['message', 'Rückgabe 📦\r\n--x'], ['package', bytes], ['base', '']))
    expect([...file]).toEqual([...bytes])
    expect(fields).toEqual({ message: 'Rückgabe 📦\r\n--x', base: '' })
  })

  test('a field with a name that every object has is a field like others', async () => {
    const { fields } = await read(of(['package', new Uint8Array([1])], ['__proto__', 'x'], ['constructor', 'y']))
    expect(Object.keys(fields).sort()).toEqual(['__proto__', 'constructor'])
    expect(Object.getPrototypeOf(fields)).toBe(Object.prototype)
  })

  test('is refused with the name of the field: no file, a text for it, two of them, a file elsewhere, a field twice, no UTF-8', async () => {
    const one = new Uint8Array([1])
    expect(await refusal(read(of(['message', 'x'])))).toEqual(['validation_failed', 'body.package'])
    expect(await refusal(read(of(['package', 'refund.tar.gz'])))).toEqual(['validation_failed', 'body.package'])
    expect(await refusal(read(of(['package', one], ['package', one])))).toEqual(['validation_failed', 'body.package'])
    expect(await refusal(read(of(['package', one], ['message', one])))).toEqual(['validation_failed', 'body.message'])
    expect(await refusal(read(of(['package', one], ['base', '1'], ['base', '2'])))).toEqual(['validation_failed', 'body.base'])
    expect(await refusal(read(of(['package', one], ['message', 'a\0b'])))).toEqual(['validation_failed', 'body.message'])
    // the line between two fields ends with digits and the letters a to f, by chance, so the text has others
    const [bytes, type] = await bodyOf(of(['package', one], ['message', 'xyz']))
    const at = Buffer.from(bytes).indexOf('xyz\r\n')
    bytes[at] = 0xff
    expect(await refusal(readForm(bytes, type, 'package'))).toEqual(['validation_failed', 'body.message'])
  })

  test('that is none, has no boundary or was cut off says so', async () => {
    const [bytes, type] = await bodyOf(of(['package', new Uint8Array(100)]))
    expect(await refusal(readForm(new Uint8Array(), type, 'package'))).toEqual(['validation_failed', 'body.package'])
    expect(await refusal(readForm(bytes, 'multipart/form-data', 'package'))).toEqual(['bad_request'])
    expect(await refusal(readForm(bytes.slice(0, 60), type, 'package'))).toEqual(['bad_request'])
    expect(await refusal(readForm(new TextEncoder().encode('{}'), type, 'package'))).toEqual(['bad_request'])
  })
})
