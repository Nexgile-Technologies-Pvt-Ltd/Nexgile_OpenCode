/**
 * Whom an area for tests reaches for real (#2215, docs/agents/only-a-test.md). Somebody tries an agent with the letter of a real customer, in an area that is there for
 * tests, and its mailbox is a real one: the customer gets an answer that nobody meant. So a person decides first about what goes to somebody outside of the company,
 * unless an administrator has said that whoever gets it knows that it is a test. In an area for real work nothing is looked at here.
 */
import { addressesAt } from '@nexgile/agent-spec/mail-addresses'
import { reachesNobody, type RealPeople, type TestsReach } from '@nexgile/agent-spec/tests-reach'
import type { JsonObject, RunScope } from '../contracts/index.ts'
import type { Recipients } from '../gateway/recipients.ts'
import { leftOutBy } from '../messages-to-one/index.ts'
import { type ActionNames, isOfSender, onlyKeeps, reachedBy, writesToSomebody } from '../night-rest/reaches.ts'
import { formsOf, formsOfPhone } from '../said-no/index.ts'

/** Through the others nothing is sent to somebody: they hold tables, documents and files. */
const SENDS: ReadonlySet<string> = new Set(['http', 'mcp', 'a2a', 'app', 'servicenow', 'worker'])

export interface RealPeopleParts {
  /** What an administrator has said about an area for tests. Null: this one is there for real work. */
  of(areaId: string): TestsReach | null
  recipients: Pick<Recipients, 'inMailsRead' | 'outside'>
}
export interface RealPeopleAsked {
  scope: RunScope
  observationIds: readonly string[]
  action: ActionNames
  /** With the true values. */
  input: JsonObject
  /** What its system knows of the action (`Systems.reaches`). */
  there: { everybody: boolean; answers: boolean; ours: readonly string[]; to: readonly string[]; isMadeUp?: true }
  /** The address of the person for whom it works. They have asked for it. */
  asker: string | null
}

export class RealPeopleInTests {
  constructor(private readonly parts: RealPeopleParts) {}

  /** Whether anything has to be looked at. `connection`: by its name in the area. */
  isFor(areaId: string, { kind, connection }: { kind: string; connection: string | undefined }): boolean {
    const rule = SENDS.has(kind) ? this.parts.of(areaId) : null
    return rule !== null && (connection === undefined || !rule.connections.includes(connection))
  }

  /** Null: nobody outside gets it, or all of them know that it is a test. */
  async look({ scope, observationIds, action, input, there, asker }: RealPeopleAsked): Promise<RealPeople | null> {
    const { people } = this.parts.of(scope.areaId)!
    const knows = leftOutBy(people)
    if (there.isMadeUp || onlyKeeps(action)) return null
    const stands = whoIn(action, input, there.to)
    const fixed = whoIn(action, action.operation, [])
    const inInput = new Set(stands.mails.map(({ address }) => address))
    const inPackage = [...fixed.mails.map(({ address }) => address), ...there.to.filter((address) => !inInput.has(address))]
    const outside = async (addresses: readonly string[]): Promise<ReadonlySet<string>> => {
      const left = addresses.filter((address) => address !== asker?.toLowerCase() && !reachesNobody(address) && !knows(formOf(address)))
      return new Set(await this.parts.recipients.outside(scope.areaId, left, there.ours))
    }
    const out = await outside([...inInput, ...inPackage])
    // who of them a telephone belongs to nobody can say, so each number outside of the list is one of somebody outside
    const isUnknown = (written: string): boolean => !formsOfPhone(written).some(knows)
    const at = [...stands.mails.filter(({ address }) => out.has(address)).map(({ path }) => path), ...stands.phones.filter(({ written }) => isUnknown(written)).map(({ path }) => path)]
    const found: RealPeople = {
      at: [...new Set(at)],
      inPackage: inPackage.some((address) => out.has(address)) || fixed.phones.some(({ written }) => isUnknown(written)),
      answers: there.answers && (await this.isAnswerOut(scope, observationIds, outside)),
      everybody: there.everybody,
    }
    return found.at.length > 0 || found.inPackage || found.answers || found.everybody ? found : null
  }

  /** Who is answered stands in no field. Then those count who stand in what was read, and while nobody knows who it is, it is somebody outside. */
  private async isAnswerOut(scope: RunScope, observationIds: readonly string[], outside: (addresses: readonly string[]) => Promise<ReadonlySet<string>>): Promise<boolean> {
    const read = await this.parts.recipients.inMailsRead(scope, observationIds)
    return read.length === 0 || (await outside(read)).size > 0
  }
}

const formOf = (address: string): string => [formsOf({ kind: 'email', is: address })].flat()[0]!

interface Stands { mails: Array<{ path: string; address: string }>; phones: Array<{ path: string; written: string }> }
/** Who gets something, and where that stands in the value. `to`: addresses of which the system says that they do. */
function whoIn(action: ActionNames, value: JsonObject, to: readonly string[]): Stands {
  const { emailsAt, at, isNearby, asWritten } = reachedBy(action, value)
  const writes = writesToSomebody(action, value)
  const also = addressesAt(value).filter(({ path, address }) => to.includes(address) || (writes && !isOfSender(path)))
  // a chat with one person: nobody knows whose telephone that is, and it is no number that somebody could write on a list
  const chat = isNearby && at.length === 0 ? Object.entries(value).filter(([, one]) => typeof one === 'string' && asWritten.includes(one.trim().toLowerCase())) : []
  return { mails: [...emailsAt, ...also], phones: [...at, ...chat.map(([name, one]) => ({ path: `/${name}`, written: String(one) }))] }
}
