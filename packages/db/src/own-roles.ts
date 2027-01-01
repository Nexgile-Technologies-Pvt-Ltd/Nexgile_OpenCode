/**
 * Whether the roles that an organisation puts together itself count there (CTL-3, the operator's switch `cloud.own_roles`; platform-api sets it).
 * Each transaction says it to the database (`app.own_roles`), so that the functions of the migration `own_roles` answer alike.
 */
let isOn: (orgId: string) => boolean = () => false

export function useOwnRolesSwitch(ask: (orgId: string) => boolean): void {
  isOn = ask
}

export const ownRolesOn = (orgId: string): boolean => isOn(orgId)

/** The setting for a transaction that is about these organisations. */
export const ownRolesSetting = (orgIds: readonly (string | undefined)[]): string => orgIds.filter((id): id is string => !!id && isOn(id)).join(',')
