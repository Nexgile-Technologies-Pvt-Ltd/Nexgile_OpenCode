/**
 * Whether people can have secrets of their own (CTL-8, the operator's switch `cloud.personal_secrets`), for the places deep inside a transaction that have no
 * services at hand. `http/deps.ts` says who answers.
 */
import { PERSONAL_SECRETS_FLAG } from '@nexgile/platform-client'

let isOn: (orgId: string) => boolean = () => false

export function usePersonalSecretsSwitch(ask: (orgId: string) => boolean): void {
  isOn = ask
}

export const personalSecretsOn = (orgId: string): boolean => isOn(orgId)
export { PERSONAL_SECRETS_FLAG }
