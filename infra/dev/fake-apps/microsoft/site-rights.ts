/**
 * Who may open what in the made-up SharePoint (ACT-3, #2137).
 *
 * - https://learn.microsoft.com/en-us/sharepoint/dev/sp-add-ins/set-custom-permissions-on-a-list-by-using-the-rest-interface
 * - https://learn.microsoft.com/en-us/sharepoint/understanding-permission-levels
 *
 * A site has three groups: its owners, its members and its visitors. Everything in it has the rights of what is above it, until somebody ends that
 * for one thing. Then that has a list of its own.
 */
import { PEOPLE, uuidOf, type Person } from '../core.ts'
import { principalOf } from './entra.ts'

/** `RoleTypeKind`: https://learn.microsoft.com/en-us/previous-versions/office/sharepoint-csom/ee536725(v=office.15) */
export interface Level { Id: number; Name: string; RoleTypeKind: number }
export const FULL: Level = { Id: 1073741829, Name: 'Full Control', RoleTypeKind: 5 }
const LIMITED: Level = { Id: 1073741825, Name: 'Limited Access', RoleTypeKind: 1 }
const READ: Level = { Id: 1073741826, Name: 'Read', RoleTypeKind: 2 }
const EDIT: Level = { Id: 1073741830, Name: 'Edit', RoleTypeKind: 6 }
export const LEVELS: readonly Level[] = [FULL, { Id: 1073741828, Name: 'Design', RoleTypeKind: 4 }, EDIT, { Id: 1073741827, Name: 'Contribute', RoleTypeKind: 3 }, READ, LIMITED]

/** Whoever can have a right. `people`: whom it lets in. */
export interface Principal { Id: number; Title: string; LoginName: string; Email: string; PrincipalType: number; UserPrincipalName: string | null; people(): readonly string[]; group: boolean }
/** What can have rights of its own. `above` leads to the site. */
export interface Place { key: string; above: Place | null; site: SiteWithRights }
export interface SiteWithRights { key: string; name: string; owners: string[]; members: string[]; visitors: string[]; /** Whom the site has met. */ met: Set<number>; levels: Level[]; above: SiteWithRights | null }
export interface Assignment { principal: number; level: number }

const user = (person: Person, at: number): Principal => ({
  Id: at + 10, Title: person.name, LoginName: `i:0#.f|membership|${principalOf(person)}`, Email: person.email, PrincipalType: 1, UserPrincipalName: principalOf(person), people: () => [person.key], group: false,
})
const USERS: readonly Principal[] = PEOPLE.map(user)
/** Groups of the company, and everybody in it. */
export const COMPANY_GROUPS: readonly Principal[] = [
  { Id: 90, Title: 'Accounting', LoginName: `c:0o.c|federateddirectoryclaimprovider|${uuidOf('group/accounting')}`, Email: 'accounting@fabrikam.test', PrincipalType: 4, UserPrincipalName: null, people: () => ['mia', 'eddie'], group: true },
  { Id: 91, Title: 'Everyone except external users', LoginName: `c:0-.f|rolemanager|spo-grid-all-users/${uuidOf('entra/tenant/fabrikam')}`, Email: 'everybody@fabrikam.test', PrincipalType: 4, UserPrincipalName: null, people: () => PEOPLE.filter(p => !p.outside).map(p => p.key), group: true },
]
export const COMPANY = [...USERS, ...COMPANY_GROUPS]

export type Need = 'read' | 'write' | 'manage' | 'own'
/** What each level lets somebody do, from the smallest to the largest. */
const RANK: Record<Need, number> = { read: 1, write: 2, manage: 3, own: 4 }
const rankOf = ({ RoleTypeKind: kind }: Level): number => ({ 1: 0, 2: 1, 3: 2, 4: 3, 5: 4, 6: 3 })[kind] ?? 1

export class SiteRights {
  /** Things with rights of their own. */
  private readonly own = new Map<string, Assignment[]>()

  /** Owners, visitors and members, as SharePoint makes them with a site. */
  groupsOf(site: SiteWithRights): Principal[] {
    const top = this.topOf(site)
    const group = (Id: number, Title: string, people: readonly string[]): Principal => ({ Id, Title: `${top.name} ${Title}`, LoginName: `${top.name} ${Title}`, Email: '', PrincipalType: 8, UserPrincipalName: null, people: () => people, group: true })
    return [group(3, 'Owners', top.owners), group(4, 'Visitors', top.visitors), group(5, 'Members', top.members)]
  }
  /** Sites below have the groups and the people of the first one. */
  private topOf(site: SiteWithRights): SiteWithRights {
    return site.above ? this.topOf(site.above) : site
  }
  principal(site: SiteWithRights, id: number): Principal | undefined {
    return [...this.groupsOf(site), ...COMPANY.filter(one => this.knows(site, one.Id))].find(one => one.Id === id)
  }
  /** Whom a site knows: those who were in it, and those whom somebody has looked up for it. */
  knows(site: SiteWithRights, id: number): boolean {
    const top = this.topOf(site)
    const person = PEOPLE[id - 10]
    return top.met.has(id) || (person !== undefined && [...top.owners, ...top.members, ...top.visitors].includes(person.key))
  }
  meet(site: SiteWithRights, id: number): void {
    this.topOf(site).met.add(id)
  }
  levels(site: SiteWithRights): Level[] {
    return this.topOf(site).levels
  }

  isOwn(place: Place): boolean {
    return place.above === null || this.own.has(place.key)
  }
  /** Those that hold for this place, its own ones or those of what is above it. */
  of(place: Place): Assignment[] {
    const own = this.own.get(place.key)
    if (own) return own
    if (place.above) return this.of(place.above)
    return [{ principal: 3, level: FULL.Id }, { principal: 4, level: READ.Id }, { principal: 5, level: EDIT.Id }]
  }
  end(place: Place, copies: boolean, person: number | null): void {
    if (this.isOwn(place)) return
    this.own.set(place.key, copies ? this.of(place).filter(one => one.level !== LIMITED.Id) : person === null ? [] : [{ principal: person, level: FULL.Id }])
  }
  inherit(place: Place): void {
    this.own.delete(place.key)
  }
  add(place: Place, principal: number, level: number): void {
    const all = [...this.of(place)]
    if (!all.some(one => one.principal === principal && one.level === level)) this.own.set(place.key, [...all, { principal, level }])
    // "SharePoint automatically assigns this permission level to users and groups when they are granted access to an item"
    for (let at = place.above; at; at = at.above) {
      const there = this.of(at)
      if (level !== LIMITED.Id && this.isOwn(at) && !there.some(one => one.principal === principal)) this.own.set(at.key, [...there, { principal, level: LIMITED.Id }])
    }
  }
  remove(place: Place, principal: number, level: number): void {
    this.own.set(place.key, this.of(place).filter(one => one.principal !== principal || one.level !== level))
  }
  may(place: Place, person: string, need: Need): boolean {
    return this.of(place).some(({ principal, level }) => {
      const its = this.levels(place.site).find(one => one.Id === level)
      return its !== undefined && rankOf(its) >= RANK[need] && this.principal(place.site, principal)?.people().includes(person)
    })
  }
  reset(): void {
    this.own.clear()
  }
}
