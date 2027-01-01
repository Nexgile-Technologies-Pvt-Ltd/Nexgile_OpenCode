/**
 * What somebody chose in the dialog of a secret of their own and did not save (CTL-8). When they are back after their sign-in ended, after
 * the page was loaded again or after **Back**, the dialog is open again with all of it but the value: that never lies in the browser, so it is typed again.
 * It waits in this tab for this person and this space, until it is saved or closed, or the person signs out (`KEPT_TYPING_PREFIX`).
 */
import type { PersonalSecret } from '@nexgile/platform-client'
import { KEPT_TYPING_PREFIX } from '../../security/clear-browser-data'
import type { Named } from '../../settings/components/picked'
import { steadyStorage, type WordStorage } from '../../shell/steady-storage'
import { formOf, type OwnSecretForm } from './model'

export interface KeptForm {
  /** The name of the secret that is changed; null: a new one. */
  of: string | null
  form: Omit<OwnSecretForm, 'value'>
}

/** Something is different from the dialog as it opens, besides the value. */
export const isBegun = (form: OwnSecretForm, one: PersonalSecret | null): boolean => JSON.stringify({ ...form, value: '' }) !== JSON.stringify(formOf(one))

const keyOf = (userId: string, orgId: string): string => `${KEPT_TYPING_PREFIX}${userId}.own-secret.${orgId}`

export function keepForm(userId: string, orgId: string, kept: { of: string | null; form: OwnSecretForm } | null, storage: WordStorage = steadyStorage('session')): void {
  if (!kept) return storage.removeItem(keyOf(userId, orgId))
  const { value: _, ...form } = kept.form
  storage.setItem(keyOf(userId, orgId), JSON.stringify({ of: kept.of, form } satisfies KeptForm))
}

const areNamed = (list: unknown): list is Named[] => Array.isArray(list) && list.every((one) => typeof one?.id === 'string' && typeof one.name === 'string')

export function keptForm(userId: string, orgId: string, storage: WordStorage = steadyStorage('session')): KeptForm | null {
  try {
    const { of, form } = (JSON.parse(storage.getItem(keyOf(userId, orgId)) ?? 'null') ?? {}) as { of?: unknown; form?: Partial<KeptForm['form']> }
    if (!form || !(of === null || typeof of === 'string')) return null
    const { name, ends, multiline, everywhere, workspaces, repositories } = form
    if (typeof name !== 'string' || typeof ends !== 'string' || !areNamed(workspaces) || !areNamed(repositories)) return null
    return { of, form: { name, ends, multiline: multiline === true, everywhere: everywhere === true, workspaces, repositories } }
  } catch {
    return null
  }
}
