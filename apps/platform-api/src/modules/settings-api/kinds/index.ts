/** Every kind of setting with what it does (CLI-10). */
import { SETTINGS_KIND_NAMES, type SettingsKind } from '@nexgile/platform-client'
import type { SettingsDriver } from '../driver.ts'
import { companyMap } from './company-map.ts'
import { content } from './content.ts'
import { general } from './general.ts'
import { git } from './git.ts'
import { people } from './people.ts'
import { rules } from './rules.ts'
import { security } from './security.ts'
import { tools } from './tools.ts'
import { workspaces } from './workspaces.ts'

const all = new Map([...general, ...people, ...git, ...security, ...tools, ...rules, ...content, ...companyMap, ...workspaces].map((d) => [d.kind, d.driver]))

export const DRIVERS = Object.fromEntries(
  SETTINGS_KIND_NAMES.map((kind) => {
    const driver = all.get(kind)
    if (!driver) throw new Error(`nobody says what a setting of the kind ${kind} does`)
    return [kind, driver]
  }),
) as unknown as Readonly<Record<SettingsKind, SettingsDriver<any>>>
