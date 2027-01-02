/**
 * The keys of an area with which steps encrypt, open, sign and check (STP-1): secrets of the area (TOL-1) that an administrator has given this purpose.
 * They are read for each step, so a new one works without a restart, and no other part of the Runtime gets one. docs/agents/protect.md is the page.
 */
import { NotNow } from '@nexgile/agent-runtime/contracts'
import { StepProblem } from '@nexgile/agent-runtime/interpreter'
import { madeUpRing, type ProtectKeys } from '@nexgile/agent-runtime/protect'
import { type AreaSecrets, opensFiles, type SecretSettings, SecretUnreadable } from '@nexgile/agent-runtime/secrets'
import type { KeyPurpose, ProtectWay } from '@nexgile/agent-spec/protect'
import { type KeyRing, type ProtectKey, ProtectProblem, readProtectKey } from '@nexgile/protect'

interface Of {
  settingsOf(areaId: string): SecretSettings
  secrets: Pick<AreaSecrets, 'readKey' | 'keptOf'>
  /** On the machine of a developer, where a package has to run before anybody has made a key. */
  isDevelopment: boolean
}
const FOR: Readonly<Record<KeyPurpose, string>> = { lock: 'to encrypt', sign: 'to sign' }
const EFFECT = 'steps that encrypt, open or sign with it fail'
const problem = (message: string): StepProblem => new StepProblem('no_key', message)

/** Whether a secret of an area is a key: then only steps get it. `files`: it is a password with which files open, and no step gets it either. */
export const isKeyOf = (all: SecretSettings, name: string): boolean | 'files' => Object.hasOwn(all, name) && (opensFiles(all[name]!) ? 'files' : all[name]!.purposes !== undefined)

/** For tests: each key comes out of its name, whatever the area has. A test would else open what partners have sent, and sign for the company. */
export const KEYS_OF_TESTS: ProtectKeys = { read: (_areaId, name, _purpose, way) => madeUpRing(name, way) }

export class AreaProtectKeys implements ProtectKeys {
  constructor(private readonly of: Of) {}

  async read(areaId: string, name: string, purpose: KeyPurpose, way: ProtectWay): Promise<KeyRing> {
    const { settingsOf, secrets, isDevelopment } = this.of
    const all = settingsOf(areaId)
    const setting = Object.hasOwn(all, name) ? all[name]! : null
    if (setting === null && isDevelopment) return madeUpRing(name, way)
    if (setting === null) throw problem(`This area has no key "${name}". An administrator makes one on the page "Secrets" of the area.`)
    // a secret of a system of the company is no key: what it locks, whoever knows it there could open
    if (!setting.purposes?.includes(purpose)) throw problem(`The secret "${name}" of the area is not there ${FOR[purpose]}. An administrator says so on its page.`)
    let texts: string[]
    try {
      texts = await secrets.readKey(areaId, name, EFFECT)
      // what signs ends with the time that was chosen when it was renewed. What locks opens for good what it has locked, until somebody deletes it
      if (purpose === 'lock') texts = [texts[0]!, ...(await secrets.keptOf(areaId, name)).map(({ value }) => value)]
    } catch (err) {
      if (!(err instanceof SecretUnreadable)) throw err
      if (err.code === 'away') throw new NotNow(`The key "${name}" cannot be read now. ${err.message}`)
      // where it lies is for the operators, and they have heard it
      throw problem(`The key "${name}" of the area cannot be read. An operator of the area finds the reason there.`)
    }
    const keys: ProtectKey[] = []
    for (const [index, text] of texts.entries()) {
      const key = await readKey(text, name, index === 0)
      if (key !== null && !keys.some(({ id }) => id === key.id)) keys.push(key)
    }
    return { name, keys }
  }
}

/** Null: one of before that is no key. The one that holds is told. */
async function readKey(text: string, name: string, holds: boolean): Promise<ProtectKey | null> {
  try {
    return await readProtectKey(text)
  } catch (err) {
    if (!(err instanceof ProtectProblem)) throw err
    if (holds) throw problem(`The key "${name}" of the area cannot be used. ${err.message}`)
    return null
  }
}
