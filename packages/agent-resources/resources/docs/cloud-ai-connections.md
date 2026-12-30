# AI connections in Cloud

This page is for Nexgile Cloud. It says how a workspace connects to an AI provider, which providers and sign-ins work
in the cloud, where your key is kept, and how an organisation shares its own keys and sets rules for models.

**Screens on this page:** a workspace's **Settings > AI** and **Choose your provider**, a workspace's **Settings >
Enterprise**, and the organisation's **Settings > AI**.

## A workspace's connections

Each workspace has its own AI connections: a provider and its key, set up in the workspace's **Settings > AI**, as in
the desktop app. Every chat, thread and task in the workspace uses them. A connection is shared by everyone who works
in the workspace, so:

| | Viewer | Editor | Owner |
|---|---|---|---|
| See the connections and whether each one works | yes | yes | yes |
| **Validate Connection** | | yes | yes |
| Add, edit, rename, remove a connection; set the default connection and model; replace a key | | | yes |

The first time its owner opens a new workspace, it shows **Choose your provider**. **Skip for now** goes on without
one; the message box then links to **Settings > AI**.

## Which providers work in the cloud

The agent runs in the cloud, not on your computer. So a provider works when the cloud can reach it with a key and a
public address. **Choose your provider** and **Settings > AI** show only those; the rest are under **Only in the
desktop app**, each with its reason.

| Works in Cloud | Only in the desktop app |
|---|---|
| Anthropic, OpenAI, Google and the other providers that take an API key | A local model on your computer, such as Ollama |
| Amazon Bedrock with access keys or an API key | Amazon Bedrock with an AWS profile or your computer's credentials |
| Microsoft Foundry with an API key | Microsoft Foundry with Microsoft Entra ID |
| Vertex AI with a pasted service-account JSON | Qwen Code, whose sign-in is a file on your computer |
| An OpenAI-compatible endpoint, LiteLLM or LM Studio at a public `https://` address | The same at a `localhost` or private network address |

**Subscription sign-ins** (Claude Pro or Max, ChatGPT, GitHub Copilot) are not offered in Cloud yet: each provider's
terms are being reviewed first. Use an API key meanwhile.

### Your own endpoint's address

An OpenAI-compatible or custom endpoint needs a public `https://` address that the workspace's network allows. The form
checks it as you type and says why an address cannot work: an address on your own computer or a private network, not
`https`, or holding a user name, password, `?…` or `#…` part. When the address is fine but the workspace's network
does not allow its host, the form says "Ask an organisation admin to allow *host* in Settings > Network access."

## Where your key is kept

- **On the workspace, encrypted** with the workspace's own key. Chats, threads and tasks use it from there. When the
  workspace is deleted, its key goes too.
- **Never in your browser.** The page does not store it or put it in an address, and your browser does not offer it for
  autofill. When you edit a connection, its key shows masked (`sk-…abcd`); **Replace key** takes a new one. Nobody sees
  a saved key in full again, us included.
- **Never in logs or the audit log.** Adding, changing and removing a connection is recorded with the person, the
  provider and the host, never the key.

**Removing a key:** **Settings > AI**, the connection's **···** menu > **Remove**. This stops the workspace using it,
but the key still works wherever else you use it: revoke it at the provider too if you no longer want it.

## Keys your organisation shares

Owners and admins can add the company's AI keys once, on the organisation's **Settings > AI** page, and share them
with all workspaces or chosen ones. In a workspace, a shared connection carries the label **Organisation**: its owner
can make it the default, and anyone who may validate can test it, but nobody in the workspace edits or removes it.

The same page sets rules that every workspace of the organisation follows:

| Rule | In a workspace |
|---|---|
| **Allowed models** | The model pickers list only those; others are refused. |
| **Allowed MCP servers** | Only those start. |
| **Default permissions** | New sessions start with them. |
| **Members may add their own AI connections** | When off, nobody adds a connection in a workspace: "Your organisation only allows its shared AI connections." |
| **Default shared connection** | Used by a workspace that has no default of its own. |

A workspace's **Settings > Enterprise** shows these rules, "Set by your organisation in Nexgile Cloud". A change reaches
running workspaces within a minute.

Subscription sign-ins, and providers that need more than a key, an address and models (Vertex AI, Amazon Bedrock,
Microsoft Foundry), cannot be shared.

## An organisation that uses no AI

Some companies may not use AI at all. An owner or admin turns it off on the organisation's **Settings > AI** page, with
**This organisation uses AI**. Nexgile asks once, then:

- no agent works in the organisation, also what runs at that moment stops, and nothing goes to a language model;
- **Cowork**, **Ask the agent**, drafts, automations and cloud runs are not offered any more. Pages that are open follow
  within a minute;
- people do everything else as before: they write and approve specs, plan, test, release and read the results;
- what agents wrote stays. The connections, their keys and the rules stay too, for the day AI is turned on again.

An automation that only sends a message or calls a web address stops as well. Everybody else reads on the same page
whether the organisation uses AI.

## When something goes wrong

| What you see | What to do |
|---|---|
| "This workspace has no AI connection yet." | Add one in **Settings > AI**, or ask the workspace's owner. |
| "Only the workspace's owner can change AI connections." | Ask the workspace's owner. |
| The agent stops with an error from the provider, such as 401 or 403 | The provider refused the key. Create a new key at the provider and use **Replace key**. Ask an admin if it is a shared connection. |
| The agent waits or retries because of the provider's limit (429) | Your provider account's rate limit was reached. It goes on by itself when the limit resets; a higher limit is set at the provider. |
| Errors from the provider for everyone | The provider may be having trouble: check its status page. Your key is not the cause. |
| "Your organisation only allows its shared AI connections." | Use a connection labelled **Organisation**, or ask an admin. |
| "This organisation uses no AI" | An owner or admin turned AI off for everybody on the organisation's **Settings > AI** page. |
| A model is not in the list | The organisation's allowed models do not include it. Ask an admin. |
| "Too many connection tests. Try again in a few minutes." | Wait a few minutes. |

We never need your key to help you. Never send it to support. [Get help with Cloud](./cloud-help.md)
