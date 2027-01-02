/**
 * Which variables of an environment that a person set themselves hold a secret: the shell that `nexgile` is used from (CLI-1), and the one that the app was
 * started with. Nobody said so, unlike the secrets of a project, so it is read from their names and their values.
 *
 * It decides only what is hidden in what a command prints (`secret-output.ts`): the command itself gets every one of them. So a variable too many costs
 * little, as long as its value is none that other texts hold too. A folder, a number and a word stay as they are.
 */
import { existsSync } from 'node:fs'
import { isAbsolute } from 'node:path'
import { ARTIFACT_SECRET_RULES, PLACEHOLDER_PASSWORD, URL_USERINFO } from '../artifacts/secret-patterns.ts'

/** What follows such a word when the variable says something about a secret, and not the secret: `SECRET_FILE`, `TOKEN_URL`, `PASSWORD_STORE_DIR`. */
const ABOUT = '(?:file|path|dir|folder|home|url|uri|host|endpoint|id|name|user|username|type|version|policy|length|limit|size|count|ttl|expir[a-z]*|store|command|cmd|helper|algorithm)(?=_|$)'
const NAMES_A_SECRET = new RegExp(
  String.raw`(?:(?:^|_)(?:[a-z\d]*(?:token|secrets?|password|passwd|passphrase|credentials?|apikey)`
  + String.raw`|(?:api|access|private|signing|encryption|master|deploy|licen[sc]e|auth|account|service|client|subscription|storage)_key)|_(?:pass|pwd|pat|jwt|dsn))`
  + String.raw`(?:_(?!${ABOUT})[a-z\d]+)*$`, 'i')
/** `STRIPE_KEY` is one, and so is `APP_KEY`; of these keys everybody may know, and they are in what programs print. */
const NAMES_A_KEY = /_key$/i
const NO_SECRET_KEY = /(?:^|_)(?:public|publishable|cache|sort|primary|foreign|partition|group|host|issue|project|team)_key$/i

const isWord = (value: string): boolean => /^(?:[\d.,:_-]+|true|false|yes|no|on|off|null|none|undefined)$/i.test(value)
const isPlace = (value: string): boolean => value.length < 4_096 && !value.includes('\n') && isAbsolute(value) && existsSync(value)
const looksMadeUp = (value: string): boolean => value.length >= 16 && !/\s/.test(value) && /\d/.test(value) && /[a-z]/i.test(value)

/** One that says by itself what it is, whatever the name: a token of a known shape, a private key, an address with a password in it. */
function showsASecret(value: string): boolean {
  return ARTIFACT_SECRET_RULES.some(({ pattern }) => value.search(pattern) !== -1)
    || [...value.matchAll(URL_USERINFO)].some(([, password]) => !PLACEHOLDER_PASSWORD.test(password!))
}

/** The names of those variables of `env` that hold a secret. */
export function secretNamesOf(env: Readonly<Record<string, string | undefined>>): string[] {
  return Object.entries(env).flatMap(([name, given]) => {
    const value = given?.trim() ?? ''
    if (value.length < 8 || isWord(value)) return []
    const isNamed = NAMES_A_SECRET.test(name) || (NAMES_A_KEY.test(name) && !NO_SECRET_KEY.test(name) && looksMadeUp(value))
    return (isNamed && !isPlace(value)) || showsASecret(value) ? [name] : []
  })
}

/** Only these, with their values. */
export function secretsOf(env: Readonly<Record<string, string | undefined>>): Record<string, string> {
  return Object.fromEntries(secretNamesOf(env).map((name) => [name, env[name]!]))
}
