/** What a setting `eventAddresses.<name>` says, in one line, for whoever reads the changes of an area and has to agree to one (docs/agents/area-settings.md). */
import { saidWords } from '../choices/later.ts'
import type { Texts } from '../i18n/index.ts'
import { visible } from '../ui/outside.ts'
import type { AddressValue } from './form.ts'
import { FORMS_BY_HAND, FORMS_KNOWN, formKey } from './words.ts'

/** Null: only its JSON says it. */
export function settingWords(texts: Texts, value: unknown): string | null {
  const { title, sign, take, input, connections, secret } = (value ?? {}) as Partial<AddressValue>
  const form = [...FORMS_KNOWN, ...FORMS_BY_HAND].find((one) => one === sign?.form)
  if (!form) return null
  const more = [
    texts.t(formKey(form)),
    Array.isArray(take) && texts.t('addresses.value.take', { events: take.map(visible).join(', ') }),
    input && Object.keys(input).length > 0 && texts.t('addresses.value.input', { fields: Object.keys(input).map(visible).join(', ') }),
    saidWords(texts, connections),
    typeof secret?.named === 'string' && texts.t('addresses.value.secret', { name: visible(secret.named) }),
  ].filter(Boolean).join('; ')
  return title ? `${visible(title)}: ${more}` : more
}
