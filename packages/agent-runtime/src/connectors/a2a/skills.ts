/** The skills of an agent of another platform, in the form in which the watch keeps the tools of a server (GTW-6): a skill is approved in the same way, and a changed one is refused until its owner has read it. */
import { type AgentCard, type CardSkill, skillDigest } from '@nexgile/agent-spec/a2a'

/** Beside the tools of MCP servers, so that nobody takes one for the other. */
const SKILL = 'skill:'
export const skillKey = (id: string): string => `${SKILL}${id}`

export interface SeenSkill {
  definition: { name: string; title: string | null; description: string | null; inputSchema: Pick<CardSkill, 'tags' | 'examples' | 'takes' | 'gives'>; outputSchema: Pick<AgentCard, 'name' | 'description' | 'version' | 'provider' | 'needs'>; hints: Record<string, never> }
  digest: string | null
  problem: string | null
}

/** Each skill of a card. The digest is over everything that stands here, so what a person reads is all that they confirm. */
export async function skillsSeen(card: AgentCard): Promise<SeenSkill[]> {
  const { name, description, version, provider, needs } = card
  return Promise.all(
    card.skills.map(async (skill) => {
      const digest = await skillDigest(card, skill.id)
      const { tags, examples, takes, gives } = skill
      const definition = { name: skillKey(skill.id), title: skill.name || null, description: skill.description || null, inputSchema: { tags, examples, takes, gives }, outputSchema: { name, description, version, provider, needs }, hints: {} }
      return { definition, digest, problem: digest === null ? 'The card names two different skills with this id.' : null }
    }),
  )
}
