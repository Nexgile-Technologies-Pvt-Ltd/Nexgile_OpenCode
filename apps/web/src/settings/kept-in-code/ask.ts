/**
 * CLI-10: the question before a person changes a setting by hand that is kept in code, wherever in the app that is: the next run of the code would write over
 * it. `AskHost.tsx` fetches this where the organisation has the settings API on, and the tab's client asks here before each request (`before-call.ts`).
 *
 * Only a request that changes a setting (`SETTING_REQUESTS`) waits, for one short reading: which settings of its kind are kept in code now. When that reading
 * fails, the request goes on: the question keeps people from a mistake and protects nothing, because whoever may change a setting may change it.
 */
import { i18n } from '@nexgile/shared/i18n'
import type { ManagedSetting, PlatformClient } from '@nexgile/platform-client'
import { isAboutSetting, settingChangedBy, type SentRequest } from '@nexgile/platform-client/schemas/settings-requests'
import { loadSettingsStrings } from '../../app-strings'
import { askOver } from '../../shell/AskHost'
import type { Before } from '../../shell/before-call'
import { askedAndCanceled } from '../../shell/errors'
import { flagsStore } from '../../shell/flags'
import { platform } from '../../shell/platform'
import { sessionStore } from '../../shell/session'
import { agree, isAgreed, SETTINGS_API_FLAG } from './model'

export interface KeptQuestion {
  items: readonly ManagedSetting[]
  personal: boolean
}

export interface AskDeps {
  client: Pick<PlatformClient, 'call'>
  isOn(orgId: string): boolean
  ask(question: KeptQuestion): Promise<boolean>
  isPersonal(orgId: string): boolean
}

const inApp: AskDeps = {
  client: platform,
  isOn: (orgId) => flagsStore.isSetOn(orgId, SETTINGS_API_FLAG),
  async ask(question) {
    await loadSettingsStrings(i18n)
    return askOver<KeptQuestion, boolean>(() => import('./KeptQuestionDialog'), question)
  },
  isPersonal: (orgId) => sessionStore.snapshot().session?.memberships.find((m) => m.orgId === orgId)?.personal === true,
}

export const asking = (deps: AskDeps): Before => (id, input) => {
  const kind = settingChangedBy(id)
  const sent = input as SentRequest | undefined
  const orgId = (sent?.params as { orgId?: unknown } | undefined)?.orgId
  if (!kind || typeof orgId !== 'string' || !deps.isOn(orgId)) return undefined
  return (async () => {
    let items: ManagedSetting[]
    try {
      items = (await deps.client.call('settingsApi.managed', { params: { orgId }, query: { kind } })).items
    } catch {
      return
    }
    const about = items.filter((item) => item.mayChange && isAboutSetting(item, sent) && !isAgreed(orgId, item))
    if (about.length === 0) return
    let goesOn: boolean
    try {
      goesOn = await deps.ask({ items: about, personal: deps.isPersonal(orgId) })
    } catch {
      // the dialog did not arrive
      return
    }
    if (goesOn) return agree(orgId, about)
    const canceled = new Error('The setting is kept in code, and the person left it as it is')
    askedAndCanceled(canceled)
    throw canceled
  })()
}

export const askFirst: Before = asking(inApp)
