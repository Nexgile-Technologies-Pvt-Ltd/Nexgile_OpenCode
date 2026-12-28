/**
 * The files of a made-up service at `files.ledgerly.test` (CNX-12, `fake-documents.ts`): what Studio meets when a person gives an address
 * instead of a file. `/ledgerly.json` and `/ledgerly.yaml` describe Ledgerly (`fake-business/ledgerly.ts`), and `/planning.svc?wsdl` is the
 * WSDL file of a service of Yardly (`fake-business/yardly.ts`); the others go wrong, each in its own way. The tests of platform-api and of the browser use the same ones.
 */
import { stringify } from 'yaml'
import type { SourceAnswer, SourceFake } from '../../apps/platform-api/test/fakes/source-server.ts'
import { createLedgerly } from './fake-business/ledgerly.ts'
import { YARDLY_SERVICES, yardlyWsdl } from './fake-business/yardly.ts'

export const SERVICE_FILES_HOST = 'files.ledgerly.test'

const PAGE = '<!DOCTYPE html>\n<html lang="en"><head><title>Sign in</title></head><body><form><label>Password <input type="password"></label></form></body></html>\n'
const text = (body: string | Uint8Array, type = 'text/plain; charset=utf-8', status = 200): SourceAnswer => ({ status, headers: { 'content-type': type }, body })
const to = (location: string): SourceAnswer => ({ status: 302, headers: { location } })

export function fakeServiceFiles(): SourceFake {
  const file = createLedgerly().openApi('https://api.ledgerly.test')
  const answers: Readonly<Record<string, (url: URL) => SourceAnswer>> = {
    '/ledgerly.json': () => text(JSON.stringify(file), 'application/json'),
    '/ledgerly.yaml': () => text(stringify(file), 'application/yaml'),
    // a program that shows a page to people, and its WSDL file behind "?wsdl"
    '/planning.svc': (url) => (/^\?wsdl$/i.test(url.search) ? text(yardlyWsdl(YARDLY_SERVICES[1]!, 'https://api.yardly.test'), 'text/xml; charset=utf-8') : text(PAGE, 'text/html; charset=utf-8')),
    // some hosts show every file as a page
    '/shown-as-page.json': () => text(JSON.stringify(file), 'text/html'),
    '/utf16.json': () => text(new Uint8Array(Buffer.from(`\uFEFF${JSON.stringify(file)}`, 'utf16le')), 'application/octet-stream'),
    '/moved.json': () => to('/ledgerly.json'),
    '/round.json': () => to('/round.json'),
    '/to-inside.json': () => to('https://10.0.0.7/openapi.json'),
    '/to-http.json': () => to('http://files.ledgerly.test/ledgerly.json'),
    '/sign-in.html': () => text(PAGE, 'text/html; charset=utf-8'),
    '/sign-in-first.json': () => to('/sign-in.html'),
    '/private.json': () => text('{"message":"Unauthorized"}', 'application/json', 401),
    '/forbidden.json': () => text(PAGE, 'text/html', 403),
    '/broken.json': () => text('Internal Server Error', 'text/plain', 500),
    '/picture.png': () => text(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0x0d]), 'image/png'),
    '/empty.json': () => text('', 'application/json'),
    '/large.json': () => text(`${JSON.stringify(file)}${' '.repeat(10 * 1024 * 1024)}`, 'application/json'),
  }
  return {
    answersFor: (host) => host === SERVICE_FILES_HOST,
    handle: ({ method, url }) => (method === 'GET' ? answers[url.pathname]?.(url) : undefined) ?? text('Not Found', 'text/plain', 404),
    failure: (status) => text(`Error ${status}`, 'text/plain', status),
  }
}
