/**
 * SRC-13 (#916): the app that a company's IT uploads to Microsoft Teams. Its manifest asks for the rights that the code reads with,
 * sends the action to the bot of the customer, keeps to the lengths of Microsoft's schema
 * (developer.microsoft.com/json-schemas/teams/v1.25/MicrosoftTeams.schema.json, 23 December 2026; the manifest was checked with
 * it on that day), and is the one that the guide shows. The package is a zip of three files.
 */
import { afterEach, describe, expect, spyOn, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { KNOWLEDGE_CONNECTION_RIGHTS, legalDocumentPath } from '@nexgile/platform-client'
import { strFromU8, unzipSync } from 'fflate'
import { TEAMS_ACTION_NAME, TEAMS_APP_FILE, teamsApp, teamsAppZip, teamsManifest } from '../pages/teams-app'

const REPO = resolve(import.meta.dir, '../../../../..')
const PICTURES = join(REPO, 'apps/web/src/public/teams-app')
const ORIGIN = 'https://specs.contoso.com'
const APP = '7c1d5f0e-1234-4a5b-8c6d-0123456789ab'
const guide = () => readFileSync(join(REPO, 'docs/specs/connect-teams.md'), 'utf8').replace(/\r\n/g, '\n')

describe('the manifest of the app in Teams', () => {
  const manifest = JSON.parse(teamsManifest(ORIGIN, ` ${APP.toUpperCase()}\n`))

  test('asks for the rights that the code reads with, in a team and not in the whole tenant, and for no other', () => {
    expect(manifest.authorization).toEqual({ permissions: { resourceSpecific: KNOWLEDGE_CONNECTION_RIGHTS.teams.map((name) => ({ name, type: 'Application' })) } })
    for (const { name } of manifest.authorization.permissions.resourceSpecific) expect(name).toMatch(/^Channel\w+\.Read\.Group$/)
  })

  test("names the customer's bot everywhere, as Microsoft writes an id", () => {
    expect([manifest.id, manifest.webApplicationInfo.id, manifest.bots[0].botId, manifest.composeExtensions[0].botId]).toEqual([APP, APP, APP, APP])
    expect(manifest.bots).toEqual([{ botId: APP, scopes: ['team'] }])
  })

  test('has one action, on a message, which asks the bot for its dialog; private and shared channels can have the app too', () => {
    expect(manifest.composeExtensions[0].commands).toEqual([{ id: 'saveToSpecs', type: 'action', title: TEAMS_ACTION_NAME, description: expect.any(String), context: ['message'], fetchTask: true }])
    expect([manifest.manifestVersion, manifest.supportsChannelFeatures]).toEqual(['1.25', 'tier1'])
  })

  test("keeps to the lengths of Microsoft's schema, and its links lead to this Nexgile", () => {
    expect(manifest.name.short.length).toBeLessThanOrEqual(30)
    expect(manifest.description.short.length).toBeLessThanOrEqual(80)
    expect(manifest.description.full.length).toBeLessThanOrEqual(4000)
    expect(manifest.developer.name.length).toBeLessThanOrEqual(32)
    expect(manifest.composeExtensions[0].commands[0].title.length).toBeLessThanOrEqual(32)
    expect(manifest.composeExtensions[0].commands[0].description.length).toBeLessThanOrEqual(128)
    expect(manifest.developer).toMatchObject({ websiteUrl: ORIGIN, privacyUrl: `${ORIGIN}${legalDocumentPath('privacy')}`, termsOfUseUrl: `${ORIGIN}${legalDocumentPath('terms')}` })
  })

  test('is what the guide shows, which names the file and the action as people see them', () => {
    expect(/```\n(\{[\s\S]+?\n\})\n```/.exec(guide())?.[1]).toBe(teamsManifest(ORIGIN, APP))
    expect(guide()).toContain(`\`${TEAMS_APP_FILE}\``)
    expect(guide()).toContain(`**${TEAMS_ACTION_NAME}**`)
  })
})

describe('the package', () => {
  const file = (name: string) => new Uint8Array(readFileSync(join(PICTURES, name)))
  let fetched: ReturnType<typeof spyOn> | undefined
  afterEach(() => fetched?.mockRestore())
  const serve = (answer: (path: string) => Response) => {
    fetched = spyOn(globalThis, 'fetch').mockImplementation((async (path: string) => answer(path)) as unknown as typeof fetch)
  }

  test('has the pictures in the sizes that Teams takes', () => {
    // the width and the height of a PNG are in its first chunk
    const size = (bytes: Uint8Array) => [new DataView(bytes.buffer, bytes.byteOffset).getUint32(16), new DataView(bytes.buffer, bytes.byteOffset).getUint32(20)]
    expect([size(file('color.png')), size(file('outline.png'))]).toEqual([[192, 192], [32, 32]])
    // the outline is white on nothing: a PNG with an alpha channel
    expect(file('outline.png')[25]).toBe(6)
  })

  test('is a zip of the manifest and the two pictures that it names, and the same bytes each time', async () => {
    serve((path) => new Response(file(path.slice('/teams-app/'.length))))
    const zip = await teamsApp(ORIGIN, APP)
    const entries = unzipSync(zip)
    expect(Object.keys(entries).sort()).toEqual(['color.png', 'manifest.json', 'outline.png'])
    expect(strFromU8(entries['manifest.json']!)).toBe(teamsManifest(ORIGIN, APP))
    expect(Object.values(JSON.parse(strFromU8(entries['manifest.json']!)).icons).sort()).toEqual(['color.png', 'outline.png'])
    expect(entries['color.png']).toEqual(file('color.png'))
    expect(teamsAppZip(teamsManifest(ORIGIN, APP), { color: file('color.png'), outline: file('outline.png') })).toEqual(zip)
  })

  test('is not made with a page in place of a picture', async () => {
    serve(() => new Response('<!doctype html>', { headers: { 'content-type': 'text/html' } }))
    expect(await teamsApp(ORIGIN, APP).then(() => 'made', (error: Error) => error.message)).toBe('no picture color')
    fetched!.mockRestore()
    serve(() => new Response(file('color.png'), { status: 503 }))
    expect(await teamsApp(ORIGIN, APP).then(() => 'made', () => 'refused')).toBe('refused')
  })
})
