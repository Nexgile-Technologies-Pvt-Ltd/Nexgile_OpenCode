/**
 * The designs of an organisation for the emails in which agents ask people (STP-3, docs/agents/mail-designs.md): the one place where the program asks how an
 * email looks, and where a design comes in, from Studio or as a file. A design draws what goes out in the name of a company. So its signature is looked at
 * again whenever it is read, with the keys that count at that moment, and its HTML is cleaned here too, whoever has signed it.
 *
 * Nothing waits for a design. When the one that a package names is not here, the one of the area draws the email, and without that one it looks as it always did.
 */
import { DESIGN_REFUSALS, type DesignRefusal, frontPageProblem, type MailDesign, type ReadDesign, verifyDesign } from '@nexgile/agent-spec/mail-designs'
import type { TrustedKey } from '@nexgile/agent-spec/release'
import type { StudioLinkMailDesign } from '@nexgile/agent-spec/studio-link'
import type { Clock } from '../contracts/index.ts'
import { addAreaEvent } from '../record/index.ts'
import {
  addMailFront, type AdminTx, type AreaActor, type AreaTx, deleteMailDesign, deleteMailFront, getMailDesignChoice, getMailDesignFile, isMailFront, listMailDesigns, listMailFronts, lockMailDesigns, type MailDesignChoice, type MailDesignRow, type MailFront,
  putMailDesign, putMailDesignChoice, type Store,
} from '../store/index.ts'

export interface MailDesignsOptions {
  store: Pick<Store, 'inArea' | 'asAdministrator'>
  clock: Pick<Clock, 'now'>
  /** The keys of the settings that releases are signed with too. */
  trusted: readonly TrustedKey[]
  /** Those that people trust on a page. They can be others with each call. */
  pageKeys?: { readonly trusted: readonly TrustedKey[] }
  log: { info(event: string, details: Record<string, string | number | null>): void; warn(event: string, details: Record<string, string | number | null>): void }
}

/** With what an email is drawn. */
export interface DesignInUse {
  name: string
  number: number
  design: MailDesign
  /** The page of the organisation that stands in front of ours. Null: none, or the area does not allow it. */
  front: string | null
}

/** `other`: what stands in the database is not what somebody has signed under this name. */
export const NOT_USED = [...DESIGN_REFUSALS, 'other'] as const
export type NotUsed = (typeof NOT_USED)[number]
export interface DesignHere extends MailDesignRow {
  /** Null: `notUsed` says why no email is drawn with it. */
  design: MailDesign | null
  notUsed: NotUsed | null
}
export interface DesignsOfArea {
  designs: DesignHere[]
  /** Null: nobody has chosen one yet. */
  choice: MailDesignChoice | null
  fronts: MailFront[]
}

type Person = AreaActor & { id: string }
export type TakenDesign = { kind: 'taken' | 'there_already'; name: string; number: number } | { kind: 'refused'; reason: DesignRefusal | 'older_number'; message: string }
/** `changed`: somebody else was faster, and nothing was written. `same`: it stood so already. `gone`: there is no such design here. */
export type DesignStep = 'done' | 'same' | 'changed' | 'gone' | 'no_page'

/** So long nobody looks at a signature again that was right. A key that was taken back counts nowhere after it. */
const KNOWN_MS = 60_000

export class MailDesigns {
  /** What was read out of a file, by its name and its digest in the database. */
  private readonly known = new Map<string, { keys: string; until: number; read: ReadDesign | { notUsed: NotUsed } }>()
  private readonly told = new Set<string>()

  constructor(private readonly options: MailDesignsOptions) {}

  private get keys(): TrustedKey[] {
    return [...this.options.trusted, ...(this.options.pageKeys?.trusted ?? [])]
  }

  // ── for an email ───────────────────────────────────────────────────────────

  /** The design for an email of this area. `named`: by the package. Null: it looks as it does without one. */
  async of(areaId: string, named: string | null): Promise<DesignInUse | null> {
    return await this.options.store.inArea(areaId, (tx) => this.in(tx, named), 'mail_designs.of')
  }

  async in(tx: AreaTx, named: string | null): Promise<DesignInUse | null> {
    const here = await listMailDesigns(tx)
    if (here.length === 0) return null
    const chosen = (await getMailDesignChoice(tx))?.design ?? null
    for (const name of new Set([named, chosen])) {
      const row = here.find((one) => one.name === name)
      if (!row) continue
      const read = await this.read(tx, row)
      if ('notUsed' in read) {
        this.tellOnce(row, read.notUsed)
        continue
      }
      const { design, number } = read
      return { name: row.name, number, design, front: design.front !== undefined && (await isMailFront(tx, design.front)) ? design.front : null }
    }
    return null
  }

  /** What stands in a file of the database, when somebody has signed it whose key counts now. */
  private async read(tx: AreaTx | AdminTx, { name, digest }: Pick<MailDesignRow, 'name' | 'digest'>): Promise<ReadDesign | { notUsed: NotUsed }> {
    const now = this.options.clock.now()
    const keys = this.keys
    const which = JSON.stringify(keys)
    const place = `${digest} ${name}`
    const before = this.known.get(place)
    if (before && before.keys === which && now.getTime() < before.until && now.getTime() >= before.until - KNOWN_MS) return before.read
    const kept = await getMailDesignFile(tx, name)
    const result = kept && (await verifyDesign(kept.file, { keys, now, organization: null }))
    const read = !result ? { notUsed: 'not_design' as const } : !result.ok ? { notUsed: result.reason } : result.version.id !== name || result.version.digest !== digest ? { notUsed: 'other' as const } : result.version
    // of the 100 designs that there can be, each has one version here
    if (this.known.size >= 200) this.known.clear()
    this.known.set(place, { keys: which, until: now.getTime() + KNOWN_MS, read })
    return read
  }
  private tellOnce({ name, number, digest }: MailDesignRow, why: NotUsed): void {
    const what = `${digest} ${why}`
    if (this.told.has(what)) return
    this.told.add(what)
    this.options.log.warn('mail_design_not_used', { design: name, number, why })
  }

  // ── what an area says ──────────────────────────────────────────────────────

  async look(areaId: string): Promise<DesignsOfArea> {
    return await this.options.store.inArea(areaId, async (tx) => {
      const designs: DesignHere[] = []
      for (const row of await listMailDesigns(tx)) {
        const read = await this.read(tx, row)
        designs.push('notUsed' in read ? { ...row, design: null, notUsed: read.notUsed } : { ...row, design: read.design, notUsed: null })
      }
      return { designs, choice: await getMailDesignChoice(tx), fronts: await listMailFronts(tx) }
    }, 'mail_designs.look')
  }

  /** Which design the emails of this area have from now on. `seen`: when the choice was made that the person has before them. */
  async choose(areaId: string, { design, seen, reason, actor }: { design: string | null; seen: Date | null; reason: string; actor: Person }): Promise<DesignStep> {
    const { store, clock } = this.options
    return await store.inArea(areaId, async (tx) => {
      await lockMailDesigns(tx)
      const before = await getMailDesignChoice(tx)
      if ((before?.setAt.getTime() ?? null) !== (seen?.getTime() ?? null)) return 'changed'
      if ((before?.design ?? null) === design) return 'same'
      if (design !== null && !(await listMailDesigns(tx)).some(({ name }) => name === design)) return 'gone'
      await putMailDesignChoice(tx, { design, reason, by: actor.id, at: clock.now() })
      await addAreaEvent(tx, clock, { type: 'mail_design.chosen', v: 1, actor, details: { design, before: before?.design ?? null, reason } })
      return 'done'
    }, 'mail_designs.choose')
  }

  /** This page of the organisation may stand in front of ours, in the emails of this area. */
  async allowFront(areaId: string, { address, reason, actor }: { address: string; reason: string; actor: Person }): Promise<DesignStep> {
    if (frontPageProblem(address) !== null) return 'no_page'
    const { store, clock } = this.options
    return await store.inArea(areaId, async (tx) => {
      if (!(await addMailFront(tx, { address, reason, by: actor.id, at: clock.now() }))) return 'same'
      await addAreaEvent(tx, clock, { type: 'mail_front.allowed', v: 1, actor, details: { address, reason } })
      return 'done'
    }, 'mail_designs.front')
  }

  /** From the next email on, the button leads to our page at once. Our page works for whoever has an email of before too. */
  async forbidFront(areaId: string, { address, reason, actor }: { address: string; reason: string; actor: Person }): Promise<DesignStep> {
    const { store, clock } = this.options
    return await store.inArea(areaId, async (tx) => {
      if (!(await deleteMailFront(tx, address))) return 'same'
      await addAreaEvent(tx, clock, { type: 'mail_front.forbidden', v: 1, actor, details: { address, reason } })
      return 'done'
    }, 'mail_designs.front')
  }

  // ── what comes in ──────────────────────────────────────────────────────────

  /** Takes a version out of its signed file. Who brings it is in the record of the area where they did it. */
  async take(areaId: string, file: Uint8Array, actor: Person): Promise<TakenDesign> {
    const { store, clock, log } = this.options
    const result = await store.inArea(areaId, async (tx): Promise<TakenDesign> => {
      await lockMailDesigns(tx)
      const read = await verifyDesign(file, { keys: this.keys, now: clock.now(), organization: await this.organizationIn(tx) })
      if (!read.ok) return { kind: 'refused', reason: read.reason, message: read.message }
      const { id: name, number, digest, title } = read.version
      const before = (await listMailDesigns(tx)).find((one) => one.name === name)
      if (before?.digest === digest) return { kind: 'there_already', name, number }
      if (before && before.number >= number) return { kind: 'refused', reason: 'older_number', message: `Version ${before.number} of "${name}" is here already, and this is version ${number}. Take a newer one into use in Studio, and bring its file.` }
      await putMailDesign(tx, { name, number, title, digest, file, by: actor.id, at: clock.now() })
      await addAreaEvent(tx, clock, { type: 'mail_design.taken', v: 1, actor, details: { design: name, number, digest } })
      return { kind: 'taken', name, number }
    }, 'mail_designs.take')
    if (result.kind === 'taken') log.info('mail_design_taken', { design: result.name, number: result.number, by: actor.id })
    return result
  }

  /** The organisation of the designs that are here. Null: there is none yet whose signature counts. */
  private async organizationIn(tx: AreaTx): Promise<{ id: string; name: string } | null> {
    for (const row of await listMailDesigns(tx)) {
      const read = await this.read(tx, row)
      if (!('notUsed' in read)) return read.organization
    }
    return null
  }

  /** Takes a design away that somebody has brought as a file. One of Studio goes when it is deleted there. */
  async remove(areaId: string, { name, reason, actor }: { name: string; reason: string; actor: Person }): Promise<DesignStep | 'of_studio'> {
    const { store, clock } = this.options
    return await store.inArea(areaId, async (tx) => {
      await lockMailDesigns(tx)
      const row = (await listMailDesigns(tx)).find((one) => one.name === name)
      if (!row) return 'gone'
      if (row.by === 'studio') return 'of_studio'
      await deleteMailDesign(tx, name)
      await addAreaEvent(tx, clock, { type: 'mail_design.removed', v: 1, actor, details: { design: name, number: row.number, reason } })
      return 'done'
    }, 'mail_designs.remove')
  }

  // ── from Studio ────────────────────────────────────────────────────────────

  /** Which of the designs of Studio are not here as Studio has them. */
  async lacking(told: readonly StudioLinkMailDesign[]): Promise<StudioLinkMailDesign[]> {
    const here = new Map((await this.options.store.asAdministrator(listMailDesigns, 'mail_designs.list')).map((row) => [row.name, row]))
    return told.filter(({ id, digest }) => here.get(id)?.digest !== digest)
  }

  /** Takes the file that Studio gave for one of them. Studio says which version is in use, so an older one may come too. */
  async takeOfStudio({ id, number, digest }: StudioLinkMailDesign, file: Uint8Array): Promise<NotUsed | null> {
    const { store, clock, log } = this.options
    const read = await verifyDesign(file, { keys: this.keys, now: clock.now(), organization: null })
    if (!read.ok) return read.reason
    const { version } = read
    if (version.id !== id || version.digest !== digest || version.number !== number) return 'other'
    await store.asAdministrator(async (tx) => {
      await lockMailDesigns(tx)
      await putMailDesign(tx, { name: id, number, title: version.title, digest, file, by: 'studio', at: clock.now() })
    }, 'mail_designs.studio')
    log.info('mail_design_taken', { design: id, number, by: 'studio' })
    return null
  }

  /** A design that Studio does not name any more was deleted there, so no email has it any more. */
  async keepOnly(told: readonly StudioLinkMailDesign[]): Promise<void> {
    const names = new Set(told.map(({ id }) => id))
    const { store, log } = this.options
    const gone = await store.asAdministrator(async (tx) => {
      const over = (await listMailDesigns(tx)).filter(({ name, by }) => by === 'studio' && !names.has(name))
      if (over.length > 0) await lockMailDesigns(tx)
      for (const { name } of over) await deleteMailDesign(tx, name)
      return over
    }, 'mail_designs.studio')
    for (const { name, number } of gone) log.info('mail_design_gone', { design: name, number, by: 'studio' })
  }
}
