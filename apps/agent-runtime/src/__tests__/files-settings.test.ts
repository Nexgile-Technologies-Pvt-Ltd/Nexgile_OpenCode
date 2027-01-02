/** What an area says about the files that come in (docs/agents/files.md): how long they stay, and which program looks for viruses. */
import { expect, test } from 'bun:test'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { bytesOfWords } from '@nexgile/agent-spec/files'
import { writeText } from '@nexgile/agent-spec/file-templates'
import { p, wordFile } from '@nexgile/file-readers/testing/word-file'
import { rulesOf, USUAL_FILES } from '../files-settings.ts'
import { parseSettings, SettingsError } from '../settings.ts'
import { ENV, SOUND } from './sound-settings.ts'

const read = (files: string) => parseSettings(SOUND.replace(/^( {4})timeZone: /m, `$1files: ${files}\n$1timeZone: `), { folder: '/tmp', env: ENV }).areas[0]!.files
function problemOf(files: string): string {
  try {
    read(files)
  } catch (err) {
    if (err instanceof SettingsError) return err.problems.map(({ field, message }) => `${field.replace(/^areas\.[^.]+\./, '')} ${message}`).join('\n')
    throw err
  }
  return ''
}

test('nobody looks for viruses unless the settings name who does, and a file that no run begins with stays for a day', () => {
  expect(parseSettings(SOUND, { folder: '/tmp', env: ENV }).areas[0]!.files).toEqual(USUAL_FILES)
  for (const nothing of ['{}', '', 'null', '{ viruses: null }', '{ keepUnusedHours: 24 }']) expect([nothing, read(nothing)]).toEqual([nothing, USUAL_FILES])
  expect(USUAL_FILES).toEqual({ from: [], keepUnusedHours: 24, spaceGb: null, viruses: null, linkMinutes: null, look: {}, pictures: { languages: { codes: ['eng', 'deu'], folder: null }, toModels: 'off', readerFolder: null, services: null } })
  expect(rulesOf(USUAL_FILES)).toEqual({ keepUnusedMs: 86_400_000, scanner: null, whenAway: 'wait' })
})

test('a program for viruses speaks as ClamAV does, or ICAP', () => {
  const programs: Array<[string, string, string]> = [['clamd', 'tcp://clamav.example.com:3310', 'ClamAV'], ['clamd', 'tcp://[::1]:3310', 'ClamAV'], ['clamd', 'unix:///run/clamav/clamd.ctl', 'ClamAV'], ['icap', 'icap://scan.example.com:1344/avscan', 'ICAP'], ['icap', 'icaps://scan.example.com/avscan', 'ICAP']]
  for (const [kind, address, name] of programs) {
    const files = read(`{ viruses: { ${kind}: "${address}", whileAway: refuse }, keepUnusedHours: 1 }`)
    expect(files).toEqual({ ...USUAL_FILES, keepUnusedHours: 1, viruses: { kind: kind as 'clamd', address, whileAway: 'refuse' } })
    expect(rulesOf(files)).toMatchObject({ keepUnusedMs: 3_600_000, whenAway: 'refuse', scanner: { name } })
    // people read the name that the company has for it
    expect(rulesOf(read(`{ viruses: { ${kind}: "${address}", name: " Virus check of IT " } }`)).scanner!.name).toBe('Virus check of IT')
  }
  // files wait for it, unless the settings say something else
  expect(read('{ viruses: { clamd: "tcp://clamav.example.com:3310" } }').viruses?.whileAway).toBe('wait')
})

test('files of events are fetched below the addresses of connections that the settings name, and nowhere else', () => {
  const withConnections = (from: string) => () => parseSettings(SOUND.replace(/^( {4})timeZone: /m, `$1files: { from: ${from} }\n$1connections:\n$1  archive: { kind: http, settings: { url: "https://files.example.com", sign_in: none } }\n$1  tools: { kind: mcp, settings: { url: "https://tools.example.com/mcp", sign_in: none } }\n$1  own: { kind: http, settings: { url: "https://drive.example.com", sign_in: { person: { authorize_url: "https://drive.example.com/a", token_url: "https://drive.example.com/t", client_id: agents } } }, secret: { env: ENCRYPTION_KEY } }\n$1timeZone: `), { folder: '/tmp', env: ENV }).areas[0]!.files.from
  expect(withConnections('[archive]')()).toEqual(['archive'])
  expect(withConnections('null')()).toEqual([])
  const says = (from: string) => {
    try {
      withConnections(from)()
    } catch (err) {
      if (err instanceof SettingsError) return err.problems.map(({ field, message }) => `${field} ${message}`).join('\n')
      throw err
    }
    return ''
  }
  expect(says('[archive, nothing, constructor]')).toBe('areas.finance.files.from.1 is no connection of this area\nareas.finance.files.from.2 is no connection of this area')
  expect(says('[tools]')).toBe('areas.finance.files.from.0 is no connection of the kind "http"')
  expect(says('[own]')).toBe('areas.finance.files.from.0 is a connection for which each person signs in, and nobody stands behind an event')
  expect(says('[archive, archive]')).toBe('areas.finance.files.from has the same name twice')
  expect(says('["https://files.example.com"]')).toContain('is no connection of this area')
  expect(says('archive')).toBe('areas.finance.files.from has to be a list')
})

test('a system gets links to files only where the settings say for how long: 1 to 60 minutes', () => {
  for (const [files, minutes] of [['{ links: { minutes: 1 } }', 1], ['{ links: { minutes: 60 } }', 60], ['{ links: null }', null]] as const) expect([files, read(files)]).toEqual([files, { ...USUAL_FILES, linkMinutes: minutes }])
  for (const minutes of ['0', '61', '1.5', '"5"', 'null']) expect([minutes, problemOf(`{ links: { minutes: ${minutes} } }`)]).toEqual([minutes, expect.stringMatching(/^files\.links\.minutes /)])
  for (const links of ['{}', '10', 'true', '{ minutes: 5, hours: 1 }']) expect([links, problemOf(`{ links: ${links} }`)]).toEqual([links, expect.stringMatching(/^files\.links/)])
})

test('what is wrong is told with its field', () => {
  expect(problemOf('{ viruses: { clamd: "clamav.example.com:3310" } }')).toBe('files.viruses.clamd is not an address such as tcp://clamav.example.com:3310 or unix:///run/clamav/clamd.ctl')
  for (const address of ['http://scan.example.com/avscan', 'icap://scan.example.com', 'icap://user:word@scan.example.com/avscan', 'scan']) expect(problemOf(`{ viruses: { icap: "${address}" } }`)).toStartWith('files.viruses.icap is not an address such as icap://')
  for (const both of ['{}', '{ clamd: "tcp://a.example.com:1", icap: "icap://a.example.com/b" }']) expect(problemOf(`{ viruses: ${both} }`)).toBe('files.viruses needs "clamd" or "icap", and not both')
  expect(problemOf('{ viruses: { clamd: "tcp://a.example.com:1", whileAway: let_through } }')).toBe('files.viruses.whileAway is "wait" or "refuse"')
  for (const hours of ['0', '721', '1.5', '"a day"']) expect(problemOf(`{ keepUnusedHours: ${hours} }`)).toStartWith('files.keepUnusedHours ')
  expect(problemOf('{ viruse: null }')).toContain('viruse')
})

test('the languages of scans and photos: English and German come with the program, and others lie in a folder', () => {
  const folder = mkdtempSync(join(tmpdir(), 'languages-'))
  try {
    writeFileSync(join(folder, 'fra.traineddata'), 'made up')
    expect(read('{ pictures: { languages: [deu] } }').pictures).toEqual({ languages: { codes: ['deu'], folder: null }, toModels: 'off', readerFolder: null, services: null })
    expect(read('{ pictures: { languageFolder: null } }').pictures).toEqual(USUAL_FILES.pictures)
    expect(read(`{ pictures: { languages: [fra, eng], languageFolder: ${JSON.stringify(folder)} } }`).pictures).toEqual({ languages: { codes: ['fra', 'eng'], folder }, toModels: 'off', readerFolder: null, services: null })
    expect(read('{ pictures: { toModels: checked } }').pictures).toEqual({ ...USUAL_FILES.pictures, toModels: 'checked' })
    expect(read('{ pictures: { toModels: off } }').pictures).toEqual(USUAL_FILES.pictures)
    expect(problemOf('{ pictures: { toModels: true } }')).toBe('files.pictures.toModels is "off", "checked" or "all"')
    // a place without "/" in front stands beside the settings
    expect(parseSettings(SOUND.replace(/^( {4})timeZone: /m, '$1files: { pictures: { languages: [fra], languageFolder: . } }\n$1timeZone: '), { folder, env: ENV }).areas[0]!.files.pictures.languages.folder).toBe(folder)
    expect(problemOf('{ pictures: { languages: [eng, fra] } }')).toBe('files.pictures.languages.1 comes not with the program: name the folder in which "fra.traineddata" lies as "languageFolder"')
    expect(problemOf(`{ pictures: { languages: [spa], languageFolder: ${JSON.stringify(folder)} } }`)).toBe(`files.pictures.languages.0 has no file "spa.traineddata" in ${JSON.stringify(folder)}`)
    expect(problemOf('{ pictures: { languages: ["../eng"] } }')).toContain('files.pictures.languages.0 is not the code of a language, such as "eng", "deu" or "fra"')
    expect(problemOf('{ pictures: { languages: [] } }')).toBe('files.pictures.languages needs at least one language')
    expect(problemOf('{ pictures: { languages: [eng, eng] } }')).toBe('files.pictures.languages has the same language twice')
    expect(problemOf('{ pictures: { language: eng } }')).toContain('files.pictures')
  } finally {
    rmSync(folder, { recursive: true })
  }
})

test('the letter head and the slides of the company are files of this machine, and one that has no place for a text is told at once', () => {
  const folder = mkdtempSync(join(tmpdir(), 'look-'))
  const write = (name: string, bytes: Uint8Array): string => (writeFileSync(join(folder, name), bytes), join(folder, name))
  try {
    const slides = writeText('pptx', '# Example', { timeZone: 'UTC' })
    if (!slides.ok) throw new Error(slides.message)
    const [word, powerPoint] = [write('letter.docx', wordFile({ body: p('Acme') + p('{{free text}}') })), write('slides.pptx', slides.bytes)]
    const { look } = read(`{ look: { word: ${JSON.stringify(word)}, powerPoint: ${JSON.stringify(powerPoint)} } }`)
    expect(Object.values(look).map((words) => bytesOfWords(words).length)).toEqual([wordFile({ body: p('Acme') + p('{{free text}}') }).length, slides.bytes.length])
    expect(Object.keys(read(`{ look: { powerPoint: ${JSON.stringify(powerPoint)} } }`).look)).toEqual(['pptx'])
    expect(read('{ look: {} }').look).toEqual({})
    expect(problemOf(`{ look: { word: ${JSON.stringify(join(folder, 'nothing.docx'))} } }`)).toBe(`files.look.word cannot be read: ${JSON.stringify(join(folder, 'nothing.docx'))} (ENOENT)`)
    expect(problemOf(`{ look: { word: ${JSON.stringify(write('plain.docx', wordFile({ body: p('Acme') })))} } }`)).toBe('files.look.word cannot be used: A letter head has one place, {{free text}}, alone in a line where the text begins, and no other one. This file has none.')
    expect(problemOf(`{ look: { powerPoint: ${JSON.stringify(word)} } }`)).toStartWith('files.look.powerPoint cannot be used: This is no presentation of PowerPoint')
    expect(problemOf(`{ look: { word: ${JSON.stringify(write('large.docx', new Uint8Array(10 * 1024 * 1024 + 1)))} } }`)).toBe('files.look.word has 11 MB, and at most 10 MB can be used: make its pictures smaller')
    expect(problemOf('{ look: { excel: a.xlsx } }')).toContain('excel')
  } finally {
    rmSync(folder, { recursive: true, force: true })
  }
})
