/** What the settings say about a connection of the kind `worker`: which of its functions gets which secret. */
import { z } from 'zod'

/** The name of a secret, as the function gets it. */
export const WORKER_SECRET = /^[a-z][a-z0-9-]{0,62}$/

export const WorkerSettingsSchema = z.strictObject({
  functions: z
    .record(z.string().min(1).max(200), z.strictObject({ secrets: z.array(z.string().regex(WORKER_SECRET, { error: 'is not a name such as tax-table' })).min(1).max(20) }))
    .default({}),
})
export type WorkerSettings = z.infer<typeof WorkerSettingsSchema>

/** Its row among the secrets of the area. */
export const workerSecretName = (connection: string, secret: string): string => `${connection}-${secret}`

/** The names of the secrets that this function gets, and no other one. */
export function secretsOf(settings: { [name: string]: unknown }, name: string): string[] {
  const functions = settings.functions as WorkerSettings['functions'] | undefined
  return functions && Object.hasOwn(functions, name) ? functions[name]!.secrets : []
}
