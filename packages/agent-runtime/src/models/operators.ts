/** Writes what an operator has to repair into the database, where their page shows it. */
import type { Clock } from '../contracts/index.ts'
import { addTrouble, deleteTroubles, type Store } from '../store/index.ts'
import type { ModelNotice } from './client.ts'

export const tellOperators =
  (parts: { store: Pick<Store, 'inArea'>; clock: Clock }) =>
  async (notice: ModelNotice): Promise<void> => {
    await parts.store.inArea(notice.areaId, (tx) => addTrouble(tx, { code: `model.${notice.code}`, about: notice.about, message: notice.message, at: parts.clock.now() }))
  }

/** Takes out of their list what is over. */
export const overForOperators =
  (parts: { store: Pick<Store, 'inArea'> }) =>
  async (areaId: string, notices: ReadonlyArray<Pick<ModelNotice, 'code' | 'about'>>): Promise<void> => {
    await parts.store.inArea(areaId, (tx) => deleteTroubles(tx, notices.map(({ code, about }) => ({ code: `model.${code}`, about }))), 'models.over')
  }
