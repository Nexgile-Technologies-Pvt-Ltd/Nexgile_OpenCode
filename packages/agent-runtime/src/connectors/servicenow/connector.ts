/**
 * The connector for ServiceNow (KDL-3), over its Table API. The package names tables and columns; of a model come only values.
 *
 * ServiceNow is quiet where another system would complain: it ignores a wrong name in a query and gives too much, applies a limit before the
 * rights, and answers 200 to a write that a rule has changed back. This connector looks at each of these and says it. (docs/agents/servicenow.md)
 */
import type { ToolCall, ToolConnector, ToolOutcome } from '../../contracts/index.ts'
import { HttpWay, type HttpWayOptions } from '../http/way.ts'
import { outputSchemaOf } from '../output.ts'
import { Dictionary } from './columns.ts'
import { Instance } from './instance.ts'
import { checkRead, readOperationOf, readTable } from './read.ts'
import { ServiceNowSettingsSchema } from './settings.ts'

export type ServiceNowConnectorOptions = HttpWayOptions

export function createServiceNowConnector(options: ServiceNowConnectorOptions): ToolConnector {
  const way = new HttpWay(ServiceNowSettingsSchema, options)
  const dictionary = new Dictionary(options.now ?? (() => new Date()))
  /** Another address is another instance with other columns, also when the connection keeps its name. */
  const placeOf = ({ areaId, connection }: ToolCall, url: string): string => JSON.stringify([areaId, connection, url])

  return {
    kind: 'servicenow',
    async read(call, signal): Promise<ToolOutcome> {
      const operation = readOperationOf(call.operation)
      const schema = outputSchemaOf(call.outputSchema)
      return way.run('read', call, async (system) => {
        const conditions = checkRead(operation, call)
        return readTable(new Instance(system), dictionary, placeOf(call, system.settings.url), operation, conditions, schema)
      }, signal)
    },
    async write(call): Promise<ToolOutcome> {
      return { kind: 'refused', code: 'read_only', message: `Nothing can be changed through "${call.connection}" yet.` }
    },
  }
}

