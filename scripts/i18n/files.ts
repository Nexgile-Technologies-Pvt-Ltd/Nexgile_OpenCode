/** EVR-5: the files of the translations: the texts of a language, and from which English text each one was made (docs/translations.md). */
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { MadeFrom, type Messages } from '../../packages/shared/src/i18n/translation-items'
import { ROOT } from './scope'

const FOLDER = 'packages/shared/src/i18n'
export const localeFile = (language: string, root = ROOT) => resolve(root, FOLDER, 'locales', `${language}.json`)
const madeFromFile = (root: string) => resolve(root, FOLDER, 'made-from.json')
const read = (path: string): Messages => (existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) : {}) as Messages
const write = (path: string, messages: Messages) => writeFileSync(path, `${JSON.stringify(Object.fromEntries(Object.keys(messages).sort().map((key) => [key, messages[key]])), null, 2)}\n`)

export const readLocale = (language: string, root = ROOT): Messages => read(localeFile(language, root))
export const writeLocale = (language: string, messages: Messages, root = ROOT): void => write(localeFile(language, root), messages)


export const readMadeFrom = (root = ROOT): MadeFrom => new MadeFrom(read(madeFromFile(root)))
export const writeMadeFrom = (madeFrom: MadeFrom, root = ROOT): void => write(madeFromFile(root), madeFrom.toFile())
