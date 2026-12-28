/** The switches of an area (docs/agents/runtime.md, "New parts of an area"). What the routes say about them is in features.integration.ts. */
import { expect, test } from 'bun:test'
import { AREA_FEATURES, hasFeature } from '../features.ts'
import { parseSettings, SettingsError } from '../settings.ts'
import { ENV, SOUND } from './sound-settings.ts'

/** The settings with this line in the area `finance`. */
const read = (line: string) => parseSettings(SOUND.replace(/^( {4})timeZone: /m, `$1${line}\n$1timeZone: `), { folder: '/tmp', env: ENV })
function problemOf(line: string): string {
  try {
    read(line)
  } catch (err) {
    if (err instanceof SettingsError) return err.problems.map(({ field, line: at, message }) => `${field} (${at}): ${message}`).join('\n')
    throw err
  }
  return ''
}
const LINE = SOUND.split('\n').findIndex((line) => line.startsWith('    timeZone: ')) + 1

test('nothing is on that the settings do not name', () => {
  const none = parseSettings(SOUND, { folder: '/tmp', env: ENV })
  expect(none.areas.map(({ features }) => features)).toEqual(none.areas.map(() => []))
  for (const line of ['features: []', 'features:', 'features: null']) expect(read(line).areas[0]!.features).toEqual([])
  for (const name of AREA_FEATURES) expect(hasFeature(none, none.areas[0]!.id, name)).toBe(false)
})

test('a name turns one part on in one area, in the same order whoever wrote it', () => {
  const settings = read('features: [sealed_box, files]')
  const { id, features } = settings.areas[0]!
  expect(features).toEqual(['files', 'sealed_box'])
  expect([hasFeature(settings, id, 'files'), hasFeature(settings, id, 'chat'), hasFeature(settings, 'nowhere', 'files')]).toEqual([true, false, false])
  for (const name of AREA_FEATURES) expect(read(`features: [${name}]`).areas[0]!.features).toEqual([name])
})

test('a name that nobody knows is a mistake, with its line and the names that exist', () => {
  const field = `areas.${parseSettings(SOUND, { folder: '/tmp', env: ENV }).areas[0]!.id}.features`
  const unknown = `is not one of ${AREA_FEATURES.join(', ')}`
  for (const name of ['made_up', 'Files', 'FILES', '"files "', '""', 'toString', 'sealed-box']) expect(problemOf(`features: [files, ${name}]`)).toBe(`${field}.1 (${LINE}): ${unknown}`)
  expect(problemOf('features: [files, chat, files]')).toBe(`${field} (${LINE}): has the same name twice`)
  expect(problemOf('features: { files: true }')).toBe(`${field} (${LINE}): has to be a list`)
  expect(problemOf('features: files')).toBe(`${field} (${LINE}): has to be a list`)
  for (const wrong of ['yes', 'true', '1', 'null']) expect(problemOf(`features: [${wrong}]`)).toStartWith(`${field}.0 (${LINE}): `)
})
