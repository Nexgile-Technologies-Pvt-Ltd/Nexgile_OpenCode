/**
 * The services of clouds that check texts for a Runtime (docs/agents/cloud-checks.md), as their makers call them, for whoever says in the rules of an
 * organisation which of them may be used. A test of the Runtime holds the two lists together.
 */
export const KNOWN_CLOUD_CHECKS: Readonly<Record<string, string>> = {
  'azure-content-safety': 'Azure AI Content Safety',
  'azure-ai-language': 'Azure AI Language',
  'bedrock-guardrail': 'Amazon Bedrock Guardrails',
  'model-armor': 'Google Model Armor',
  'nemo-guardrails': 'NVIDIA NeMo Guardrails',
}
