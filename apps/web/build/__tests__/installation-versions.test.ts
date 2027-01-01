/**
 * CTL-10 (#2390): `/installation-versions.json` of the web app (../installation-versions.ts), which installations for one customer read to learn of a newer
 * version: the build emits it, the development server answers it, and it is what an installation understands.
 */
import { describe, expect, test } from 'bun:test'
import type { Plugin } from 'vite'
import { KNOWN_VERSIONS, VersionList } from '../../../platform-api/src/modules/installation/versions'
import { INSTALLATION_VERSIONS_FILE, webInstallationVersions } from '../installation-versions'

type Answer = { headers: Record<string, string>; body: string | undefined; next: boolean }
type Served = (req: { method: string }, res: { setHeader: (name: string, value: string) => void; end: (body?: string) => void }, next: () => void) => void

const plugin = webInstallationVersions() as Plugin & {
  generateBundle: (this: { emitFile: (file: { type: string; fileName: string; source: string }) => void }) => void
  configureServer: (server: { middlewares: { use: (path: string, serve: Served) => void } }) => void
}

describe('the list of versions for installations', () => {
  test('the build emits it, and an installation reads the versions in it', () => {
    const files: { type: string; fileName: string; source: string }[] = []
    plugin.generateBundle.call({ emitFile: (file) => files.push(file) })
    expect(files.map((file) => file.fileName)).toEqual([INSTALLATION_VERSIONS_FILE])
    expect(VersionList.parse(JSON.parse(files[0]!.source)).versions).toEqual([...KNOWN_VERSIONS])
  })

  test('the development server answers it for GET and HEAD, and passes on everything else', () => {
    let at = ''
    let serve: Served | undefined
    plugin.configureServer({ middlewares: { use: (path, handler) => ((at = path), (serve = handler)) } })
    expect(at).toBe('/installation-versions.json')
    const ask = (method: string): Answer => {
      const answer: Answer = { headers: {}, body: undefined, next: false }
      serve!({ method }, { setHeader: (name, value) => (answer.headers[name] = value), end: (body) => (answer.body = body) }, () => (answer.next = true))
      return answer
    }
    expect(VersionList.parse(JSON.parse(ask('GET').body!)).versions).toHaveLength(KNOWN_VERSIONS.length)
    expect(ask('GET').headers['Content-Type']).toBe('application/json')
    expect(ask('HEAD')).toMatchObject({ body: undefined, next: false })
    expect(ask('POST')).toMatchObject({ body: undefined, next: true })
  })
})
