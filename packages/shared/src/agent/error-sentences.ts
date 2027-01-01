/**
 * The sentences from which an error of an agent is put together, beside the ready texts of `ERROR_DEFINITIONS` (errors.ts). They stand in one
 * list because a workspace says them in English, and a page shows them in the language of whoever reads it (`../i18n/built-in.ts`): a
 * sentence that is not here stays English there. `{{name}}` is what changes.
 */
export const ERROR_SENTENCES = {
  stopped: 'The agent stopped',
  ended: 'Its process ended unexpectedly ({{reason}}).',
  noMemoryInCloud: 'The system ended its process, most likely because the workspace ran out of memory. Stop an app or a build you do not need, or give the workspace a larger size.',
  noMemoryHere: 'The system ended its process, most likely because this computer ran out of memory. Close programs you do not need.',
  kept: 'What it did so far is kept: send your message again, or ask it to go on.',
  cloudNetwork: "The workspace could not reach the AI service, or the answer broke off. Try again. If it stays like this, ask an organisation admin to check the AI connection and the workspace's network access.",
  noTools: 'Model "{{model}}" does not support tool/function calling, which is required for Nexgile Code. Please choose a different model with tool support in Settings.',
  htmlPage: 'Received an unexpected HTML error page{{details}} instead of a JSON API response. This is usually caused by a proxy, firewall, or captive portal intercepting the request. Check your proxy settings in Settings > Network.',
  // What only who looks after a shared connection can repair, not who chats with it
  sharedKey: 'The provider rejected the API key of this AI connection.',
  sharedCredentials: 'The credentials of this AI connection are missing or invalid.',
  sharedSignIn: 'The sign-in of this AI connection has expired.',
  sharedBilling: 'The account behind this AI connection has a billing issue.',
  sharedDataPolicy: "The data policy of this AI connection's account does not allow this model.",
  sharedNoModel: 'The provider does not know this model.',
  sharedContextFull: "The chat and the agent's instructions fill the context window that this AI connection gives the model.",
  sharedOtherModel: "Your organisation shares this connection: an owner or admin can repair it in the organisation's AI settings, or you choose another model.",
  sharedOtherConnection: "Your organisation shares this connection: an owner or admin can repair it in the organisation's AI settings, or you choose a model of another connection.",
} as const

/** How a sentence reads in a person's personal space (ADR 0014), where nobody else looks after anything. */
export const ERROR_SENTENCES_PERSONAL: Partial<Record<keyof typeof ERROR_SENTENCES, string>> = {
  cloudNetwork: "The workspace could not reach the AI service, or the answer broke off. Try again. If it stays like this, check the AI connection and the workspace's network access in the settings.",
  sharedOtherModel: 'You can repair it in the AI settings of your space, or choose another model.',
  sharedOtherConnection: 'You can repair it in the AI settings of your space, or choose a model of another connection.',
}

/** A sentence with its values put in. */
export const errorSentence = (name: keyof typeof ERROR_SENTENCES, values: Record<string, string> = {}): string =>
  ERROR_SENTENCES[name].replace(/\{\{(\w+)\}\}/g, (_, value: string) => values[value] ?? '')
