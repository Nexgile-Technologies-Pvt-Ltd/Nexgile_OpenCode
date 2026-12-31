/** The door of a check over the lines on which the Runtime asks an index of the company. */
import { aboutStore, type CompanyIndexLines, type CompanyIndexSettings, keepsFiles } from '../../connectors/company-index/index.ts'
import type { IndexDoor } from './plan.ts'

export function indexDoor(lines: CompanyIndexLines, { areaId, connection, settings, filesModel }: { areaId: string; connection: string; settings: CompanyIndexSettings; /** Of a store that makes the vectors itself. */ filesModel: string }): IndexDoor {
  const { store, use, index = null, fields = null, texts } = settings
  return {
    system: store, title: aboutStore(store).title, use: use === 'write' ? 'write' : 'read', index, fields, texts: texts !== undefined, keepsFiles: keepsFiles(store) ? { model: filesModel } : null,
    run: (around, work) => lines.with(store, { areaId, connection, ...around }, work),
  }
}
