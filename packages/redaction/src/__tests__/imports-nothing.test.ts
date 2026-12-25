/** This package and `@nexgile/db` run in the Runtime at a customer, which must not bring `@nexgile/shared` (ADR 0033). */
import { describe, expect, test } from 'bun:test'
import { readFileSync, readdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import * as passedOn from '@nexgile/shared/utils/redaction'
import * as redaction from '../index.ts'

const PACKAGE = resolve(import.meta.dir, '..', '..')
const scanner = new Bun.Transpiler({ loader: 'ts' })
const manifest = (folder: string) => JSON.parse(readFileSync(join(folder, 'package.json'), 'utf8')) as Record<string, Record<string, string> | undefined>

describe('@nexgile/redaction', () => {
  test('its source imports nothing and its package.json names no dependency', () => {
    const files = readdirSync(join(PACKAGE, 'src')).filter(name => name.endsWith('.ts'))
    expect(files).toEqual(['index.ts'])
    expect(scanner.scanImports(readFileSync(join(PACKAGE, 'src', 'index.ts'), 'utf8'))).toEqual([])
    const { dependencies, devDependencies, peerDependencies, optionalDependencies } = manifest(PACKAGE)
    expect({ dependencies, devDependencies, peerDependencies, optionalDependencies }).toEqual({ dependencies: undefined, devDependencies: undefined, peerDependencies: undefined, optionalDependencies: undefined })
  })

  test('@nexgile/shared/utils/redaction passes on the same functions', () => {
    expect(Object.keys(passedOn).sort()).toEqual(Object.keys(redaction).sort())
    expect(passedOn.redactSecretsInText).toBe(redaction.redactSecretsInText)
  })

  test('@nexgile/db takes only this package of the repository, so the Runtime can use it', () => {
    const own = Object.keys({ ...manifest(resolve(PACKAGE, '..', 'db')).dependencies }).filter(name => name.startsWith('@nexgile/'))
    expect(own).toEqual(['@nexgile/redaction'])
  })
})
