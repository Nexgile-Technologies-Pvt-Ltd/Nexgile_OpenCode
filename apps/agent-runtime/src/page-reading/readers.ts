/**
 * Who reads everything on the pages of an area that are pictures (BLD-4): the small models on this machine, or a model or a service of the customer, as
 * the setting `pageReading` says it, and for how much money. docs/agents/files.md is the page.
 */
import { type ServiceIdentities, ServiceProblem } from '@nexgile/agent-runtime/agent-memory'
import { type Clock, type ContentChecks, type ContentOf, type ContentPlace, type Decimal, type ModelClient, type OfTexts } from '@nexgile/agent-runtime/contracts'
import { type ClassDesk, OF_NO_CASE, withTextsOf } from '@nexgile/agent-runtime/classes'
import type { Network } from '@nexgile/agent-runtime/http'
import { CheckAway, type ContentPolicy, keepsFrom, mayLeave, MeaningsAway } from '@nexgile/agent-runtime/content-checks'
import {
  keyPlaceOf, mostOfPage, type PageReading, pageServiceKind, type PageServiceSettings, type PageShower, pictureToSend, type PiecesPlan, type PiecesReader, priceOfPage, readerByModel, readerByService, readerHere, READS_HERE, RulesAway, type RulesForPages, type Sends,
  SIDE_FOR_SERVICES, tryPageService,
} from '@nexgile/agent-runtime/recognition'
import { addressOf } from '@nexgile/agent-runtime/models'
import { type AreaSecrets, SecretUnreadable } from '@nexgile/agent-runtime/secrets'
import type { ReadingLevel } from '@nexgile/agent-spec/schema'
import type { AreaSettingsNow } from '../area-settings/kinds.ts'
import { whyNotPageService } from '../area-settings/page-services.ts'
import { hasFeature } from '../features.ts'
import type { Settings } from '../settings.ts'

/** Why nobody can read more than the words in an area, for the page that says what is missing. */
export type WhyNoReader =
  /** Whoever runs the program has named no folder with the small models. */
  | 'no_folder'
  /** The settings name no model for the role any more. */
  | 'no_model'
  | 'not_seeing'
  /** Nobody can hold a limit of money without one. */
  | 'no_price'
  /** The service is not connected any more, or whoever runs the program does not allow it. */
  | 'no_service'

export type FoundReader = { kind: 'here' } | { kind: 'model'; connection: string; model: string; ofPage: Decimal } | { kind: 'service'; service: string; settings: PageServiceSettings; ofPage: Decimal }
/** Null: `why` says what is missing. */
export type ReaderOrWhy = { reader: FoundReader; why: null } | { reader: null; why: WhyNoReader }
export type ReaderNow = { setting: PageReading } & ReaderOrWhy

export interface PageReadersParts {
  settings: Pick<Settings, 'areas'>
  areaSettings: Pick<AreaSettingsNow, 'of' | 'onChange'>
  models: Pick<ModelClient, 'call' | 'highestCost'> & Required<Pick<ModelClient, 'takesPictures'>>
  labelsOf(areaId: string): Promise<readonly string[]>
  shower: Pick<PageShower, 'show'>
  /** For a text of a case, and for one that belongs to none. */
  content: Pick<ContentChecks, 'check'>
  contentOutside: Pick<ContentChecks, 'check'>
  policyOf(areaId: string, of: ContentOf): ContentPolicy | Promise<ContentPolicy>
  /** Whether a server of the company looks at the texts of this place. It gets no picture. */
  companyLooks(areaId: string, place: ContentPlace): boolean
  /** For the services of other companies: their keys, the way to them, and who the Runtime is in their clouds. */
  secrets: Pick<AreaSecrets, 'readPlace'>
  network: Pick<Network, 'fetch'>
  identities: ServiceIdentities
  clock: Clock
  /** A page of a class such as PROTECTED goes only to a model or a service that may have it (GRD-3). */
  classes: Pick<ClassDesk, 'isOn' | 'ofPage' | 'whyNoModel' | 'whyNoSystem'>
  /** For a test: the small models in this folder. */
  here?(folder: string): PiecesReader
}

/** What a model costs is asked for with every list of pages, and changes only with the settings, which say so. A price can end by itself, though. */
const KNOWN_MS = 30_000

const NO_RULES: RulesForPages = { forModel: (_owner, texts) => Promise.resolve(texts), hides: () => Promise.resolve(false) }

export class PageReaders {
  private readonly here = new Map<string, PiecesReader>()
  private readonly known = new Map<string, { until: number; now: Promise<ReaderNow> }>()

  constructor(private readonly parts: PageReadersParts) {
    parts.areaSettings.onChange(({ areaId }) => this.forget(areaId))
  }

  /** What the settings or the prices say has changed, and nobody was told. */
  forget(areaId: string): void {
    this.known.delete(areaId)
  }

  isOn(areaId: string): boolean {
    return hasFeature(this.parts.settings, areaId, 'files') || hasFeature(this.parts.settings, areaId, 'knowledge')
  }

  /** What the settings of the area say now, and who reads. */
  of(areaId: string): Promise<ReaderNow> {
    const at = performance.now()
    const known = this.known.get(areaId)
    if (known && known.until > at) return known.now
    const now = this.look(areaId)
    this.known.set(areaId, { until: at + KNOWN_MS, now })
    // nobody waits half a minute for what has failed once
    now.catch(() => this.known.delete(areaId))
    return now
  }

  /** Who reads the made-up pages of a measurement. What an area hides does not stand on them, so they go as they are. */
  planOfTest(areaId: string): Promise<PiecesPlan | null> {
    return this.planOf(areaId, 'everything', { isMadeUp: true })
  }

  /** One that the area has not chosen yet, for a made-up page. `settings`: of a service that nobody has saved. */
  async planToTry(areaId: string, by: string, settings: PageServiceSettings | null): Promise<PiecesPlan | WhyNoReader> {
    const setting = { ...this.parts.areaSettings.of(areaId, 'pageReading'), by }
    const { reader, why } = settings ? { reader: { kind: 'service' as const, service: by, settings, ofPage: priceOfPage(settings) }, why: null } : await this.find(areaId, by)
    return reader ? this.planWith(areaId, 'everything', setting, reader, { isMadeUp: true }) : why
  }

  /** All that the area could choose: the models on this machine, each role of its models, and each service that is connected. */
  async choices(areaId: string): Promise<Array<{ by: string } & ReaderOrWhy>> {
    const { areaSettings } = this.parts
    const names = [READS_HERE, ...Object.keys(areaSettings.of(areaId, 'models')), ...Object.keys(areaSettings.of(areaId, 'pageServices'))]
    return Promise.all(names.map(async (by) => ({ by, ...(await this.find(areaId, by)) })))
  }

  /** `wished`: what the field or the knowledge base of the file says. Null: only the words are read. */
  async planOf(areaId: string, wished: ReadingLevel | null, { isMadeUp = false } = {}): Promise<PiecesPlan | null> {
    if (!this.isOn(areaId)) return null
    const level = wished ?? this.parts.areaSettings.of(areaId, 'pageReading').level
    if (level === 'text') return null
    const { setting, reader } = await this.of(areaId)
    return reader && this.planWith(areaId, level, setting, reader, { isMadeUp })
  }

  private planWith(areaId: string, level: ReadingLevel, setting: PageReading, reader: FoundReader, { isMadeUp }: { isMadeUp: boolean }): PiecesPlan {
    const same = { level, name: setting.by, mostPages: setting.pagesOfFile }
    if (reader.kind === 'here') return { ...same, model: null, reader: this.readerHere(this.folderOf(areaId)!), atOnce: 1, money: null }
    const { ofPage } = reader
    const paid = { ...same, atOnce: setting.atOnce, money: { ofPage, aDay: setting.moneyOfDay, aFile: setting.moneyOfFile } }
    const { sends } = setting
    const rulesOf = isMadeUp ? () => NO_RULES : this.rulesOf
    if (reader.kind === 'service') {
      const service = this.readerOfService(areaId, reader, sends, rulesOf(['to_model', 'to_system']))
      return { ...paid, model: null, reader: this.ofClass(service, isMadeUp ? null : (of) => this.parts.classes.whyNoSystem(areaId, of, reader.service)) }
    }
    const labels = this.parts.areaSettings.of(areaId, 'modelConnections')[reader.connection]?.labels ?? []
    return {
      ...paid, model: `${reader.connection} ${reader.model}`,
      reader: this.ofClass(readerByModel({ models: this.parts.models, labelsOf: (area) => this.parts.labelsOf(area), send: (page, signal) => pictureToSend(page, { rules: rulesOf(['to_model']), shower: this.parts.shower, sends }, signal) }, { role: setting.by, ofPage }), isMadeUp ? null : (of) => this.parts.classes.whyNoModel(areaId, of, { name: reader.connection, labels })),
    }
  }

  /** The system that gets the pictures of the pages. Null: they stay on this machine, or it is not connected any more. `connection`: of a model. */
  goesTo(areaId: string, { service, connection }: { service?: string | undefined; connection?: string | undefined }): string | null {
    const { areaSettings } = this.parts
    if (service !== undefined) {
      const settings = areaSettings.of(areaId, 'pageServices')[service]
      return settings ? new URL(pageServiceKind(service)!.addressOf(settings)).host : null
    }
    const model = connection === undefined ? undefined : areaSettings.of(areaId, 'modelConnections')[connection]
    return !model || model.kind === 'on-this-machine' ? null : new URL(addressOf(model)).host
  }

  /** Whether the service takes this key in place of the one that holds. Null: it gets no key, because the Runtime signs in there as its machine. */
  async tryKey(service: string, settings: PageServiceSettings, key: string, signal: AbortSignal): Promise<Awaited<ReturnType<typeof tryPageService>> | null> {
    const { clock, identities, network } = this.parts
    return settings.key === undefined ? null : tryPageService({ kind: pageServiceKind(service)!, settings, key: () => Promise.resolve(key), clock, fetch: network.fetch, identities }, signal)
  }

  /** Asks before each page whether its class lets it go there. `whyNot`: null for made-up pages, which have none. */
  private ofClass(reader: PiecesReader, whyNot: ((of: OfTexts) => Promise<string | null>) | null): PiecesReader {
    return {
      read: async (page, signal) => {
        const of = whyNot === null ? OF_NO_CASE : await this.parts.classes.ofPage(page.owner)
        const why = (await whyNot?.(of)) ?? null
        return why === null ? withTextsOf(of, () => reader.read(page, signal)) : { kind: 'failed', why: 'not_allowed', message: why }
      },
    }
  }

  private readerOfService(areaId: string, { service, settings }: { service: string; settings: PageServiceSettings }, sends: Sends, rules: RulesForPages): PiecesReader {
    const { clock, identities, network, secrets, shower } = this.parts
    const folder = this.folderOf(areaId)
    return readerByService({
      kind: pageServiceKind(service)!, settings, clock, fetch: network.fetch, identities,
      key: async () => {
        try {
          return await secrets.readPlace(areaId, `pageServices.${service}`, keyPlaceOf(settings)!, 'no page is read there, and they wait')
        } catch (error) {
          throw error instanceof SecretUnreadable ? new ServiceProblem(error.code === 'away' ? 'away' : 'key', 'Its key cannot be read.') : error
        }
      },
      send: (page, signal) => pictureToSend(page, { rules, shower, sends, mostSide: SIDE_FOR_SERVICES }, signal),
      here: folder === null ? null : this.readerHere(folder),
    })
  }

  private async look(areaId: string): Promise<ReaderNow> {
    const setting = this.parts.areaSettings.of(areaId, 'pageReading')
    return { setting, ...(await this.find(areaId, setting.by)) }
  }

  private async find(areaId: string, by: string): Promise<ReaderOrWhy> {
    const { areaSettings, models, labelsOf } = this.parts
    if (by === READS_HERE) return this.folderOf(areaId) === null ? { reader: null, why: 'no_folder' } : { reader: { kind: 'here' }, why: null }
    if (pageServiceKind(by) !== null) {
      const area = this.parts.settings.areas.find(({ id }) => id === areaId)
      const settings = areaSettings.of(areaId, 'pageServices')[by]
      if (!area || !settings || whyNotPageService(area, by) !== null) return { reader: null, why: 'no_service' }
      return { reader: { kind: 'service', service: by, settings, ofPage: priceOfPage(settings) }, why: null }
    }
    const chosen = areaSettings.of(areaId, 'models')[by]
    if (!chosen) return { reader: null, why: 'no_model' }
    if ((await models.takesPictures({ areaId, role: by, labels: await labelsOf(areaId), ...OF_NO_CASE })) === null) return { reader: null, why: 'not_seeing' }
    const ofPage = await mostOfPage(this.parts, areaId, by)
    return ofPage === null ? { reader: null, why: 'no_price' } : { reader: { kind: 'model', connection: chosen.connection, model: chosen.model, ofPage }, why: null }
  }

  private folderOf(areaId: string): string | null {
    return this.parts.settings.areas.find(({ id }) => id === areaId)?.files.pictures.readerFolder ?? null
  }

  /** One for all areas with the same folder: it reads one page at a time, because it takes all processors. */
  private readerHere(folder: string): PiecesReader {
    const reader = this.here.get(folder) ?? (this.parts.here ?? readerHere)(folder)
    this.here.set(folder, reader)
    return reader
  }

  /** `places`: a service is a system outside and reads as a model does, so what the area hides from either of them it does not get. */
  private readonly rulesOf = (places: ReadonlyArray<'to_model' | 'to_system'>): RulesForPages => ({
    forModel: async (owner, texts) => {
      const { areaId } = owner
      const [checks, caseId] = 'file' in owner ? [this.parts.contentOutside, 'pages'] : [this.parts.content, owner.caseId]
      try {
        let left: string[] | null = texts
        for (const place of places) left = left && (await mayLeave(checks, { areaId, caseId, place, value: left }))
        return left
      } catch (error) {
        throw error instanceof MeaningsAway || error instanceof CheckAway ? new RulesAway(error.message) : error
      }
    },
    hides: async (owner) => {
      const { areaId } = owner
      const looks = places.some((place) => this.parts.companyLooks(areaId, place))
      if (!looks && this.parts.companyLooks(areaId, 'from_outside')) return 'never'
      const policy = await this.parts.policyOf(areaId, 'file' in owner ? { areaId, caseId: 'pages' } : { areaId, caseId: owner.caseId, about: { run: owner.runId } })
      return looks || places.some((place) => keepsFrom(policy, place))
    },
  })
}
