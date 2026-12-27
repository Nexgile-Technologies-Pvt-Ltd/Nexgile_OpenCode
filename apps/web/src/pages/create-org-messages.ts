/** What a wrong name or address of an organisation says, for `/orgs/new` and the first page after a first sign-in. */
import type { NameFault, SlugFault } from './create-org'

export const NAME_FAULT_KEYS: Record<NameFault, string> = {
  required: 'web.orgs.create.nameRequired',
  tooLong: 'web.orgs.create.nameTooLong',
  invalid: 'web.orgs.create.nameInvalid',
}

export const SLUG_FAULT_KEYS: Record<SlugFault, string> = {
  required: 'web.orgs.create.slugRequired',
  invalid: 'web.orgs.create.slugInvalid',
}
