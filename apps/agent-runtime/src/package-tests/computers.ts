/**
 * The computers of the tests of a package (SBX-4): each one shows the pages that its test has in `start`, and nothing else is there. A link is
 * pressed by its name. One that leads to a page with `sends` is a button that sends something, so a person has to say yes first, as at a real
 * site. A page of a test is a text: it has no field, nothing to sign in with, and no picture.
 */
import type { ComputerAct, ComputerAnswer, ComputerAsks, ComputerCall, ComputerOpened, ComputerPage, Computers, ComputerSaid } from '@nexgile/agent-runtime/contracts'
import { isOfSites, type TestPage } from '@nexgile/agent-spec/schema'

/** What the pages of one connection are in a test. `next`: what the test lets go wrong with the next page. */
export interface PagesOfComputer {
  pages: readonly TestPage[]
  failure(): Promise<Response | null>
}
interface Link { name: string; address: string; sends: TestPage['sends'] }
export interface ReadPage { title: string; text: string; links: readonly Link[] }

interface Tab { address: string; shown: ReadPage; before: Array<Pick<Tab, 'address' | 'shown'>> }
interface Kept {
  call: ComputerCall
  web: PagesOfComputer
  tabs: Tab[]
  here: number
  /** What each act was answered with: the same one again does nothing. */
  answers: Map<string, Promise<ComputerSaid>>
}
interface Outcome { end: ComputerSaid['end']; why: string | null; asks: ComputerAsks | null; refused: string[] }

const EMPTY: ReadPage = { title: '', text: '', links: [] }
const DONE: Outcome = { end: 'done', why: null, asks: null, refused: [] }
const stopped = (why: string, refused: string[] = []): Outcome => ({ end: 'stopped', why, asks: null, refused })
const NO_FIELDS = 'The pages of a test have no fields, only links.'

export class ComputersOfTest implements Computers {
  private readonly kept = new Map<string, Kept>()

  /** `webOf`: the pages behind a connection of a test. Null: that test is over. `read`: what a browser shows of a page. */
  constructor(private readonly webOf: (of: NonNullable<ComputerCall['of']>) => PagesOfComputer | null, private readonly read: (pages: readonly TestPage[], address: string) => { address: string; page: ReadPage }) {}

  open(call: ComputerCall): Promise<ComputerOpened> {
    if (this.kept.has(call.id)) return Promise.resolve({ kind: 'open', isNew: false, startMs: 0 })
    const web = call.of ? this.webOf(call.of) : null
    if (web === null) return Promise.resolve({ kind: 'refused', code: 'no_box', message: 'The test is over.' })
    this.kept.set(call.id, { call, web, tabs: [{ address: 'about:blank', shown: EMPTY, before: [] }], here: 0, answers: new Map() })
    return Promise.resolve({ kind: 'open', isNew: true, startMs: 0 })
  }

  async act(id: string, key: string, ask: Parameters<Computers['act']>[2]): Promise<ComputerAnswer> {
    const one = this.kept.get(id)
    if (!one) return { kind: 'gone', why: 'The browser has ended.' }
    const known = one.answers.get(key)
    if (known) return known
    const answer = this.work(one, ask).then((outcome) => said(one, outcome))
    one.answers.set(key, answer)
    return answer
  }

  close(id: string): Promise<void> {
    this.kept.delete(id)
    return Promise.resolve()
  }

  private async work(one: Kept, ask: Parameters<Computers['act']>[2]): Promise<Outcome> {
    const tab = one.tabs[one.here]!
    switch (ask.do) {
      case 'look': return DONE
      case 'open': return this.go(one, tab, ask.address)
      case 'press': case 'enter': return this.press(one, tab, ask)
      case 'back': {
        const last = tab.before.pop()
        if (!last) return stopped('There is no page before this one.')
        Object.assign(tab, last)
        return DONE
      }
      case 'tab': {
        if (one.tabs[ask.tab - 1] === undefined) return stopped(`There is no tab ${ask.tab}.`)
        one.here = ask.tab - 1
        return DONE
      }
      case 'fill': case 'choose': case 'attach': return stopped(`There is no field "${ask.on}" on the page. ${NO_FIELDS}`)
      case 'sign_in': case 'code': return stopped(`Nobody can sign in on this page. ${NO_FIELDS}`)
      default: return stopped('Nobody works by hand on the pages of a test.')
    }
  }

  private async press(one: Kept, tab: Tab, ask: Extract<ComputerAct, { do: 'press' | 'enter' }> & { by: string; aim?: boolean }): Promise<Outcome> {
    const name = ask.on.trim().toLowerCase()
    const link = tab.shown.links.find((each) => each.name.toLowerCase() === name)
    if (ask.do === 'enter' || !link) return stopped(`There is no link or button "${ask.on}" on the page.`)
    const { sends } = link
    const needsYes = sends !== undefined && ask.by !== 'person' && !(sends === 'send' && one.call.free.includes(link.name))
    if (needsYes) {
      const { host, pathname } = new URL(link.address)
      const asks: ComputerAsks = { for: sends, on: link.name, fields: [], to: `POST ${host}${pathname}`, says: [], seal: `${tab.address} ${link.name} ${link.address}` }
      if (ask.yes?.seal !== asks.seal || ask.aim) return { end: 'asks', why: null, asks, refused: [] }
    }
    return ask.aim ? DONE : this.go(one, tab, link.address)
  }

  private async go({ call, web }: Kept, tab: Tab, to: string): Promise<Outcome> {
    if (!URL.canParse(to)) return stopped(`"${to}" is no address.`)
    const { address, page } = this.read(web.pages, to)
    // the site that is asked first, and the one to which it leads
    for (const { hostname } of [new URL(to), new URL(address)]) {
      if (!isOfSites(hostname, call.sites) || isOfSites(hostname, call.never)) return stopped(`"${hostname}" is not on the list of the sites that may be opened.`, [hostname])
    }
    const failure = await web.failure()
    if (tab.address !== 'about:blank') tab.before.push({ address: tab.address, shown: tab.shown })
    Object.assign(tab, { address, shown: failure ? { title: `Error ${failure.status}`, text: `The site answers with the error ${failure.status}.`, links: [] } : page })
    return DONE
  }
}

function said({ tabs, here }: Kept, { end, why, asks, refused }: Outcome): ComputerSaid {
  const { address, shown: { title, text, links } } = tabs[here]!
  const page: ComputerPage = { address, title, text, controls: links.map(({ name, sends }) => ({ kind: sends === undefined ? 'link' : 'button', name })), tabs: tabs.map((tab) => ({ title: tab.shown.title, address: tab.address })), here: here + 1 }
  return { kind: 'said', end, why, asks, page, sight: null, focus: null, file: null, refused, notes: [], hadUnseen: false, saved: null }
}
