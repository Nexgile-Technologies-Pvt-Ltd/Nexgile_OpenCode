/**
 * Phones for the apps that the workspaces of an organisation build (MCH-8, docs/cloud/phone-apps.md). Behind `cloud.phone_emulator`. A workspace fetches
 * Google's Android tools only after a person of the organisation has accepted their licence, once.
 *
 * GET /api/v1/orgs/:orgId/settings/phones   orgs.phones.get         org.read
 * PUT /api/v1/orgs/:orgId/settings/phones   orgs.phones.setLicence  org.update (owner, admin); audited `org.phone_licence_accepted` and `org.phone_licence_withdrawn`
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { Id } from './common.ts'

export const PHONES_FLAG = 'cloud.phone_emulator'

/** The "Android Software Development Kit License Agreement", by the date in its text. With a newer one, organisations are asked again. */
export const ANDROID_LICENCE = { date: '2019-01-16', url: 'https://developer.android.com/studio/terms' } as const

export const OrgPhones = z.strictObject({
  /** Null: nobody has accepted the text that holds now. */
  accepted: z.strictObject({
    at: z.iso.datetime(),
    /** Null: this person is not in the organisation any more. */
    by: z.string().max(200).nullable(),
  }).nullable(),
})
export type OrgPhones = z.infer<typeof OrgPhones>

/** `licence`: the date of the text that the person had before them. */
export const SetPhoneLicenceBody = z.strictObject({ isAccepted: z.boolean(), licence: z.iso.date() })
export type SetPhoneLicenceBody = z.infer<typeof SetPhoneLicenceBody>

const SETTINGS = '/api/v1/orgs/:orgId/settings/phones'
const OrgParams = z.strictObject({ orgId: Id })

export const PHONES_ROUTES = {
  'orgs.phones.get': defineRoute({ id: 'orgs.phones.get', method: 'GET', path: SETTINGS, params: OrgParams, response: OrgPhones, auth: 'session', scope: 'org' }),
  'orgs.phones.setLicence': defineRoute({ id: 'orgs.phones.setLicence', method: 'PUT', path: SETTINGS, params: OrgParams, body: SetPhoneLicenceBody, response: OrgPhones, auth: 'session', scope: 'org' }),
} as const
