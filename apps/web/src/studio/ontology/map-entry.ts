/**
 * What the business map of a Studio project and the company map say of an entry (CMP-4). Both have the same states, risks and decisions, and the
 * parts of this folder show both. Where only one of the two knows something, it may be missing here.
 */
import type {
  CompanyMapDecide, CompanyMapDecision, CompanyMapEntry, CompanyMapItem, CompanyMapKind, CompanyMapList, StudioMapDecide, StudioMapDecision, StudioMapEntry, StudioMapItem, StudioMapKind, StudioMapList,
} from '@nexgile/platform-client'

/** `variant` is in a project only. */
export type MapKind = StudioMapKind | CompanyMapKind
export interface MapKey { kind: MapKind; id: string }

type OfProject = Pick<StudioMapItem, 'inPackage'>
type OfCompany = Pick<CompanyMapItem, 'ends' | 'area' | 'counts' | 'leaving' | 'keeps' | 'proposed'>
export interface MapItem extends Omit<StudioMapItem, 'kind' | 'id' | keyof OfProject>, MapKey, Partial<OfProject>, Partial<OfCompany> {}

/** `counts`: an approved text of it is in use. Only the company map says it. */
export interface MapName extends MapKey { title: string | null; state: MapItem['state'] | null; counts?: boolean }
export type MapDecision = Omit<StudioMapDecision, 'decision' | 'version'> & { decision: StudioMapDecision['decision'] | CompanyMapDecision['decision']; version: StudioMapDecision['version'] | CompanyMapDecision['version'] }
export interface MapHistory { decisions: MapDecision[]; more: boolean }

type OfProjectEntry = Pick<StudioMapEntry, 'file' | 'approvalNotKnown' | 'rule'>
type OfCompanyEntry = Pick<CompanyMapEntry, 'more' | 'may' | 'leave' | 'inCode' | 'from'>
type Same = Omit<StudioMapEntry, keyof StudioMapItem | keyof OfProjectEntry | 'names' | 'proposals' | 'blocks' | 'history' | 'decides'>
export interface MapEntry extends MapItem, Same, Partial<OfProjectEntry>, Partial<OfCompanyEntry> {
  names: MapName[]
  /** `from`: somebody gave it from a project of Studio. Only the company map says it. */
  proposals: (StudioMapEntry['proposals'][number] & Partial<Pick<CompanyMapEntry, 'from'>>)[]
  blocks: (StudioMapEntry['blocks'][number] | CompanyMapEntry['blocks'][number])[]
  history: MapDecision[]
  decides: StudioMapEntry['decides']
}

type Facets = StudioMapList['facets']
export interface MapEntries extends Omit<StudioMapList, 'version' | 'entries' | 'facets' | 'settings' | 'mayDecide' | 'approvedByYou'> {
  entries: MapItem[]
  facets: Omit<Facets, 'kinds' | 'owners'> & { kinds: { value: MapKind; count: number }[]; owners: CompanyMapList['facets']['owners']; areas?: CompanyMapList['facets']['areas'] }
  settings: StudioMapList['settings'] & { alone?: boolean }
  mayDecide?: boolean
  may?: CompanyMapList['may']
  leaving?: number
  proposed?: number
  approvedByYou: { total: number; keys: MapKey[] }
}

export type MapDecide = StudioMapDecide | CompanyMapDecide
export type MapDecided<Entry extends MapEntry = MapEntry> = { entry: Entry; version: number | null }
/** Several entries that are approved at once: all of them, or none. `lead`: the one of them that the person has open, when the others belong to it. Only the company map knows it. */
export interface MapApprove { entries: (MapKey & { seen: string; revision: number })[]; lead?: MapKey; note?: string }
export interface MapApproved { approved: MapKey[]; version: number | null }
