/**
 * Keys and passwords in the files of a package: in the text of each file, with its comments, and in a field whose name says that it holds
 * one. No message repeats what was found.
 */
import { decode, placesOf } from '../files/text.ts'
import type { PackageFiles, PackageMemory } from '../files/index.ts'
import { filePath, pathText, walkSteps, type ProblemPath } from '../schema/index.ts'
import { holdsSecret, secretsInWords } from '../secrets/index.ts'
import type { Add } from './finding.ts'
import type { Known } from './known.ts'

/** A field of a request that holds a secret: `X-Api-Key`, `client_secret`, `password`. */
const SECRET_NAME = /^(?:x-)?(?:[a-z]+[-_])?(?:api[-_]?key|access[-_]?key|secret(?:[-_]key)?|client[-_]?secret|password|passwd|pwd|passwort|kennwort|token|credentials?)$/i

const MESSAGE = 'This looks like a key or a password. Everybody who sees the package could use it, also in every old version.'
const fixFor = (where: string) => `Take it out of ${where}, and put the secret into the settings of the connection. Then make a new one at the system that gave it, because this one was seen.`

export function checkSecrets(files: PackageFiles, known: Known, add: Add, memory?: PackageMemory): void {
  const said = new Set<string>()
  for (const [file, bytes] of files) {
    if (memory?.withoutSecret.has(bytes)) continue
    const decoded = decode(bytes)
    if (!decoded.ok) {
      if (holdsSecret(bytes)) add({ code: 'SECRET_IN_PACKAGE', file, path: [], message: MESSAGE, fix: fixFor(file) })
      else memory?.withoutSecret.add(bytes)
      continue
    }
    const { text } = decoded.file
    const places = secretsInWords(text)
    if (places.length === 0) {
      memory?.withoutSecret.add(bytes)
      continue
    }
    const at = placesOf(text)
    for (const [start] of places) {
      const spot = at(start)
      if (said.has(`${file}:${spot.line}`)) continue
      said.add(`${file}:${spot.line}`)
      add({ code: 'SECRET_IN_PACKAGE', file, path: [], spot, message: MESSAGE, fix: fixFor(`line ${spot.line} of ${file}`) })
    }
  }

  const inside = (file: string, path: ProblemPath, value: unknown) => {
    if (typeof value !== 'object' || value === null) return
    for (const [name, inner] of Object.entries(value)) {
      const place = [...path, Array.isArray(value) ? Number(name) : name]
      if (typeof inner !== 'string') inside(file, place, inner)
      else if (!Array.isArray(value) && SECRET_NAME.test(name) && inner.trim() !== '' && !inner.includes('${')) {
        add({ code: 'SECRET_IN_PACKAGE', file, path: place, message: MESSAGE, fix: fixFor(`"${pathText(place)}" in ${file}`) })
      }
    }
  }
  for (const part of ['actions', 'reads'] as const) {
    for (const [id, { call }] of Object.entries(known.pkg[part])) {
      for (const field of ['headers', 'query', 'body', 'values'] as const) {
        const value = (call as Record<string, unknown>)[field]
        inside(filePath(part, id), ['call', field], value)
      }
    }
  }
  for (const [id, workflow] of Object.entries(known.pkg.workflows)) {
    walkSteps(workflow, (step, path) => {
      if ('with' in step) inside(filePath('workflows', id), [...path, 'with'], step.with)
    })
  }
}
