/** TIM-3: an organisation that offers a strong model and a quick one, for the tests of the agent's long work. */
import type { ModelWord } from '@nexgile/platform-client'
import type { PlatformTestDb } from './platform-db.ts'

export const OPUS = 'claude-opus-4-8'
export const SONNET = 'claude-sonnet-4-6'
export const HAIKU = 'claude-haiku-4-5'
const WORDS: Record<ModelWord, string> = { strong: OPUS, recommended: SONNET, quick: HAIKU }

type Admin = PlatformTestDb['admin']

/** What the connection `slug` offers, and what an admin put behind the words (null: nobody said it). */
export async function offerModels(admin: Admin, orgId: string, slug: string, models: readonly string[] = [SONNET, OPUS, HAIKU], words: Record<ModelWord, string> | null = WORDS): Promise<void> {
  await admin`update org_ai_connections set models = ${[...models]}::jsonb, default_model = ${models[0]!} where org_id = ${orgId} and slug = ${slug}`
  const behind = words && Object.fromEntries(Object.entries(words).map(([word, model]) => [word, { connection: slug, model }]))
  await admin`update org_ai_policies set model_words = ${behind}::jsonb, allowed_models = null where org_id = ${orgId}`
}

/** An admin allows only these; null: all of them again. */
export const allowModels = async (admin: Admin, orgId: string, models: readonly string[] | null): Promise<void> => void (await admin`update org_ai_policies set allowed_models = ${models && [...models]}::text[] where org_id = ${orgId}`)
