/**
 * The connector for ServiceNow (KDL-3), over its Table API. The package names tables and columns; of a model come only values.
 *
 * ServiceNow is quiet where another system would complain: it ignores a wrong name in a query and gives too much, applies a limit before the
 * rights, and answers 200 to a write that a rule has changed back. This connector looks at each of these and says it. (docs/agents/servicenow.md)
 */
import { TableReadCallSchema } from '@nexgile/agent-spec/schema'
import type { FoundWrite, ToolCall, ToolConnector, ToolOutcome } from '../../contracts/index.ts'
import { CallFailure } from '../failure.ts'
import { fileCallsOf } from '../file-places/index.ts'
import { HttpWay, type HttpWayOptions, type OpenSystem } from '../http/way.ts'
import { outputSchemaOf } from '../output.ts'
import { Dictionary } from './columns.ts'
import { RecordFiles } from './files.ts'
import { Instance } from './instance.ts'
import { conditionsOf } from './query.ts'
import { checkRead, readOperationOf, readTable } from './read.ts'
import { type Place, SearchRights } from './rights.ts'
import { DEFAULT_ATTEMPT_COLUMN, type ServiceNowSettings, ServiceNowSettingsSchema } from './settings.ts'
import { testServiceNow } from './test.ts'
import { changeRecord, createRecord, findRecords, operationIn, wantedOf, writeOperationOf } from './write.ts'

export type ServiceNowConnectorOptions = HttpWayOptions

export function createServiceNowConnector(options: ServiceNowConnectorOptions): ToolConnector & Required<Pick<ToolConnector, 'test'>> {
  const way = new HttpWay(ServiceNowSettingsSchema, options)
  const now = options.now ?? (() => new Date())
  const dictionary = new Dictionary(now)
  const rights = new SearchRights(now)
  /** Another address is another instance with other columns, also when the connection keeps its name. */
  const placeOf = ({ areaId, connection, forPerson }: ToolCall, system: OpenSystem<ServiceNowSettings>): Place => ({
    instance: new Instance(system), dictionary, rights, place: JSON.stringify([areaId, connection, system.settings.url]),
    account: JSON.stringify('person' in system.settings.sign_in ? { forPerson } : system.settings.sign_in),
  })
  const attemptOf = ({ attemptId }: ToolCall, { settings }: OpenSystem<ServiceNowSettings>) => ({ column: settings.attempt_column ?? DEFAULT_ATTEMPT_COLUMN, id: attemptId })

  const files = fileCallsOf<OpenSystem<ServiceNowSettings>>({
    run: (kind, call, work, signal) => way.run(kind, call, work, signal),
    keeperOf: (call, system, { changes }) => RecordFiles.open(placeOf(call, system), system, changes),
    now,
  })

  return {
    kind: 'servicenow',
    test: (asked) => testServiceNow(options, asked),
    opens: files.opens,
    async read(call, signal): Promise<ToolOutcome> {
      const ofFiles = files.read(call, signal)
      if (ofFiles) return ofFiles
      const operation = readOperationOf(call.operation)
      const schema = outputSchemaOf(call.outputSchema)
      return way.run('read', call, async (system) => {
        const conditions = checkRead(operation, call)
        return readTable(placeOf(call, system), operation, conditions, schema)
      }, signal)
    },
    async write(call, signal): Promise<ToolOutcome> {
      const ofFiles = files.write(call, signal)
      if (ofFiles) return ofFiles
      const operation = writeOperationOf(call.operation)
      const schema = outputSchemaOf(call.outputSchema)
      return way.run('write', call, async (system) => {
        const { id, ...wanted } = wantedOf(operation, call)
        const at = placeOf(call, system)
        return id === null ? createRecord(at, { ...wanted, id }, attemptOf(call, system), schema) : changeRecord(at, { ...wanted, id }, call.expectVersion, schema)
      }, signal)
    },

    /** The version of a read counts only for a change of the record that it names by its id. */
    isSameRecord(read, write) {
      const [asked, change] = [TableReadCallSchema.safeParse(read.operation), operationIn(write.operation)]
      if (!asked.success || change?.change !== 'update' || asked.data.table !== change.table) return false
      try {
        const { id } = wantedOf(change, write)
        return conditionsOf(asked.data, read.input).some(({ column, is, values }) => column === 'sys_id' && is === 'equals' && values[0] === id)
      } catch (error) {
        if (error instanceof CallFailure) return false
        throw error
      }
    },

    async findWrite(call, signal): Promise<FoundWrite | null> {
      const ofFiles = files.findWrite(call, signal)
      if (ofFiles) return ofFiles
      const operation = writeOperationOf(call.operation)
      // what a change has done stands in the record itself, and the check of the package looks at it
      if (operation.change === 'update' || call.attemptId === null) return null
      const schema = outputSchemaOf(call.outputSchema)
      let times: number | null = null
      const outcome = await way.run('read', call, async (system) => {
        const found = await findRecords(placeOf(call, system), wantedOf(operation, call), attemptOf(call, system), schema)
        times = found?.times ?? null
        return { kind: 'done', output: found?.output ?? null, at: (found?.at ?? now()).toISOString(), version: null, more: false, notes: found?.notes ?? [] }
      }, signal)
      if (outcome.kind !== 'done') return { kind: 'not_known', code: outcome.code, message: outcome.message }
      if (times === null) return null
      return times === 0 ? { kind: 'not_found' } : { kind: 'found', times, output: outcome.output, notes: outcome.notes }
    },
  }
}

