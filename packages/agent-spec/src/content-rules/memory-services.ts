/**
 * The memory services that the Runtime knows (docs/agents/memory.md), with the names of their companies, for whoever says in the rules of an organisation
 * which of them may be used. A test of the Runtime holds the two lists together.
 */
export const KNOWN_MEMORY_SERVICES: Readonly<Record<string, string>> = {
  agentcore: 'Bedrock AgentCore',
  azurefoundry: 'Azure AI Foundry',
  mcp: 'MCP server',
  mem0: 'Mem0',
  own: 'Own service',
  supermemory: 'Supermemory',
  vertex: 'Vertex AI Memory Bank',
}
