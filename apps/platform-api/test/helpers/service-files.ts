/** A network of its own for Studio's look at an address (CNX-12): the made-up files of `infra/dev/fake-service-files.ts`, and hosts inside a network. */
import { fakeServiceFiles, SERVICE_FILES_HOST } from '../../../../infra/dev/fake-service-files.ts'
import type { ServiceFileRules } from '../../src/studio/ontology/service-file.ts'

/** Nobody is asked there: a public address that stands for the made-up host. */
const OUTSIDE = '93.184.215.14'
export const HOSTS: Readonly<Record<string, readonly string[]>> = {
  [SERVICE_FILES_HOST]: [OUTSIDE],
  'half-inside.acme.test': [OUTSIDE, '192.168.1.5'],
  'inside.acme.test': ['10.1.2.3'],
  'metadata.acme.test': ['169.254.169.254'],
  'six.acme.test': ['fd00::7'],
  localhost: ['127.0.0.1', '::1'],
}

/** `asked`: every address that was really asked, with the names of the headers that went along. */
export function serviceFilesNetwork(): ServiceFileRules & { asked: Array<{ url: string; headers: string[] }> } {
  const fake = fakeServiceFiles()
  const asked: Array<{ url: string; headers: string[] }> = []
  return {
    asked,
    resolve: async (host) => HOSTS[host] ?? Promise.reject(new Error('ENOTFOUND')),
    async fetch(input, init) {
      const headers = Object.fromEntries(new Headers(init.headers))
      asked.push({ url: input, headers: Object.keys(headers).sort() })
      const { status, headers: said, body } = await fake.handle({ method: init.method ?? 'GET', host: new URL(input).host, url: new URL(input), headers, body: new Uint8Array() })
      return new Response(body as string | Uint8Array<ArrayBuffer> | undefined, { status, headers: said })
    },
  }
}
