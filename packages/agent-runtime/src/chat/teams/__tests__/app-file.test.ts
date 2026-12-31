/** The app file for Teams, held against the published checker of Microsoft, and its pictures read back. */
import { inflateSync } from 'node:zlib'
import Ajv from 'ajv'
import draft04 from 'ajv/lib/refs/json-schema-draft-04.json'
import { describe, expect, test } from 'bun:test'
import { unzipSync } from 'fflate'
import { type AppFile, appFile, manifestOf } from '../app-file.ts'
// https://developer.microsoft.com/en-us/json-schemas/teams/v1.31, as it was on 28 December 2026 (MIT, Microsoft), without what the file does not use
import published from './teams-app.schema.json'

const APP: AppFile = { appId: 'A2A10BE0-0000-4000-8000-00000000000A', name: 'Finance agents', company: 'Acme', colour: '#1f6feb', address: 'https://agents.acme.test:8443/finance', knowsPeople: false, at: new Date('2026-12-28T12:35:00Z') }
const checker = new Ajv({ schemaId: 'auto', format: false }).addMetaSchema(draft04)
const [isManifest, isTexts] = [checker.compile(published.manifest), checker.compile(published.texts)]
const filesOf = (app: Partial<AppFile> = {}): Record<string, Uint8Array> => unzipSync(appFile({ ...APP, ...app }))
const jsonIn = (bytes: Uint8Array): any => JSON.parse(new TextDecoder().decode(bytes))

describe('the app file', () => {
  test.each<[string, Partial<AppFile>]>([
    ['as it usually is', {}],
    ['with the sign-in of the company', { knowsPeople: true }],
    ['with the permission for files', { at: new Date('2027-01-15T00:00:00Z') }],
    ['long names and other scripts', { name: 'Fragen & Antworten für die Buchhaltung 🙂🙂🙂 in Köln', company: 'Größte Gesellschaft für "alles" mit beschränkter Haftung 🙂' }],
  ])('%s: Microsoft’s own checker takes it', (_name, app) => {
    const files = filesOf(app)
    expect(Object.keys(files).sort()).toEqual(['color.png', 'de.json', 'manifest.json', 'outline.png'])
    for (const [check, name] of [[isManifest, 'manifest.json'], [isTexts, 'de.json']] as const) {
      const isRight = check(jsonIn(files[name]!))
      expect(check.errors ?? []).toEqual([])
      expect(isRight).toBe(true)
    }
    expect(files['manifest.json']!.toString()).not.toContain('\ufffd')
  })

  test('says who the bot is, where a sign-in may open, and nothing of a secret', () => {
    expect(manifestOf(APP)).toMatchObject({ id: APP.appId.toLowerCase(), version: '1.20261228.755', name: { short: 'Finance agents' }, validDomains: ['agents.acme.test:8443'], bots: [{ botId: APP.appId.toLowerCase(), supportsFiles: true, scopes: ['personal', 'groupChat', 'team'] }] })
    expect(manifestOf(APP)).not.toHaveProperty('webApplicationInfo')
    expect(manifestOf({ ...APP, knowsPeople: true })).toHaveProperty('webApplicationInfo', { id: APP.appId.toLowerCase(), resource: `api://botid-${APP.appId.toLowerCase()}` })
  })

  test('asks for the permission for files from the day on which Teams takes it, and not a minute earlier', () => {
    const [id, until] = [APP.appId.toLowerCase(), new Date('2027-01-14T23:59:59Z')]
    for (const knowsPeople of [false, true]) expect(manifestOf({ ...APP, at: until, knowsPeople })).not.toHaveProperty('authorization')
    const at = new Date('2027-01-15T00:00:00Z')
    expect(manifestOf({ ...APP, at })).toMatchObject({ webApplicationInfo: { id }, authorization: { permissions: { resourceSpecific: [{ name: 'File.ReadWriteSelected.User', type: 'Application' }] } } })
    expect(manifestOf({ ...APP, at, knowsPeople: true })).toHaveProperty('webApplicationInfo.resource', `api://botid-${id}`)
  })

  test('the pictures: 192 by 192 on the colour of the company, and 32 by 32 in white alone on nothing', () => {
    const pixels = (png: Uint8Array): { size: number[]; at(x: number, y: number): number[] } => {
      const bytes = Buffer.from(png)
      expect(bytes.subarray(1, 4).toString()).toBe('PNG')
      const [width, height] = [bytes.readUInt32BE(16), bytes.readUInt32BE(20)]
      const rows = inflateSync(bytes.subarray(41, 41 + bytes.readUInt32BE(33)))
      return { size: [width, height], at: (x, y) => [...rows.subarray(y * (1 + width * 4) + 1 + x * 4, y * (1 + width * 4) + 5 + x * 4)] }
    }
    const files = filesOf()
    const [colour, outline] = [pixels(files['color.png']!), pixels(files['outline.png']!)]
    expect([colour.size, outline.size]).toEqual([[192, 192], [32, 32]])
    expect([colour.at(0, 0), colour.at(191, 191), colour.at(70, 70)]).toEqual([[0x1f, 0x6f, 0xeb, 255], [0x1f, 0x6f, 0xeb, 255], [255, 255, 255, 255]])
    for (let i = 0; i < 32 * 32; i++) expect(outline.at(i % 32, Math.floor(i / 32)).slice(0, 3)).toEqual([255, 255, 255])
    expect([outline.at(0, 0)[3], outline.at(31, 31)[3], outline.at(10, 8)[3]]).toEqual([0, 0, 255])
  })
})
