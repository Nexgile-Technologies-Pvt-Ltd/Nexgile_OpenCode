# Message rules: what may go to a model

Code goes to a model, and so does everything that lies beside it: a key in a settings file, a customer's name in a test, the name of a project that nobody
should know yet. With message rules you say what must not leave, and each text is looked at before it goes to a model (CTL-13, #2393).

## Make a rule

An Owner or Admin, or whoever has the right to set rules, opens **Settings**, **Message rules**, **Add a rule**. A rule has three parts: what is looked for,
what happens then, and a name. The name is what people read when a rule stops them, so do not write into it what is secret.

| What is looked for | How it is found |
| --- | --- |
| **Keys and passwords** | By their shape: keys of cloud providers and of some 40 other services, tokens, private keys. By the name before them: `DB_PASSWORD=`, `"clientSecret":`, `--password`, "the password is", and passwords in addresses |
| **Personal data** | 20 kinds that you pick, such as names, dates of birth, bank accounts and tax numbers. A number with a check digit is found only when the digit is right |
| **Own words** | Words that you list, one to a line. Capital letters and accents make no difference, and a word is found only as a whole. A name of several words is found over the end of a line too, also in a comment and in a file that an agent reads with numbers in front of its lines |
| **Own pattern** | A regular expression, for numbers of your own such as `K-[0-9]{6}` |
| **A subject** | You say in a sentence what a text must not be about. A model reads each text and says whether it is |
| **Files by their name** | `*.pem`, `customers*.csv`, `secrets/**`. What is in the file does not matter. Their lines are also left out where a search, a diff or `head` prints them |
| **Your own checking service** | An address of yours gets the text and [decides](#your-own-checking-service) |

| What happens then | |
| --- | --- |
| **Write down** | The text goes on as it is. The record says what was found |
| **Hide** | A sign goes on in its place. In the chat people see it as `[hidden: bank account]`, and as `[hidden: own word]` where words or a pattern of your own found it |
| **Ask the person** | The person says whether it goes on as it is. Without a yes it is hidden, and also where nobody is there to answer: in automations, in threads that work by themselves and in tasks of the cloud |
| **Refuse** | A message does not go on. The person reads which rule it was and whom to ask. Of a file or a result only a sentence goes on that says why it is missing |

Where several rules find the same words, the strictest counts. A change holds in chats that are open within a minute.

**Try it** first. The box beside the rules shows what a model would get of a text or of a file. Nothing of it is kept, and it does not count in the numbers.
Names, addresses and user names stand in most code too, and they are found there: try such a rule with a few of your own files before you turn it on.

A rule can hold only together with a **rule set**, where your organisation has some: then it holds for the people, groups and repositories of the set. The rules and **Try it** stand on the page **Settings, Rule sets** too, beside the sets. Whoever deletes a set is told which rules go with it.

## Where it holds

Before each call to a model, in every chat, thread and automation of a workspace, for:

- what a person writes, and what they attach
- what is read from files
- the results of commands and of sources
- what the agent has from you and from its own work: your own instructions, modes, skills and notes, the tools of your sources, and what was said before

The [quick chat](#in-the-quick-chat) is checked too, and so is [what Nexgile asks a model by itself](#what-nexgile-asks-a-model-by-itself). The checks run in your workspace itself, so a text with something to hide does not travel for it. Only two kinds of rules ask
somebody else: a subject asks a model, and your own service is asked by Nexgile. Both get the text after everything that the other rules hide was taken out.

What Nexgile and the engine tell a model themselves is no message of anybody and stays as it is: the instructions of the agent and of the built-in modes, and what
its own tools say about themselves. Where you changed the text of a built-in mode, your text is looked at. The names of Nexgile, Claude and Anthropic stay readable where
they stand alone, and so do the addresses in the line that an agent writes under a commit.

**Nothing goes on that nobody could look at.** Where the rules of a workspace are not known yet, where a request cannot be read, and where the check itself
fails, the request stays in the workspace and the agent says why. Names take more memory than anything else. When a workspace has too little of it left, a
request with names to hide waits for up to 45 seconds and is then refused with a sentence that says what to do.

A PDF that would travel whole to a model does not, while something is hidden: nobody can look into it on its way. A sentence stands in its place, and the agent
can read the file's text with a command, which is looked at like any other.

**Signs keep their meaning.** The same name has the same sign everywhere in a workspace, and two names have two signs, so a model can still tell them apart.
When the agent changes a file that holds a hidden value, the value stays in the file. A command that would need the value itself is not run: the agent hears
why, and the person can run it.

### In a chat

- **Your message** is looked at before the chat keeps it. What a rule hides has its sign in the chat, in the chat's title and in every notification. A line under
  the message names the rule and whom to ask. In the list of steps, a crossed eye says the same of what a command or a file answered.
- **A message that a rule refuses** reaches no model. The chat says which rule it was, and your words are back in the box, so that you can change them.
- **Where a rule asks**, a card names it. **Send it as it is** lets it through, in this chat alone. **Keep it hidden**, **Stop** and ten minutes without an answer
  leave the sign. What you typed waits in memory only: after a restart of the workspace it stays hidden.
- **A file that you attach** stays in the workspace as it is, like the files of a repository, and the agent gets its text with signs. Where a rule names the file, or
  its whole text is held back, the chat keeps a sentence in its place and not the file.
- **A file that a rule names** is not opened for an agent, whichever tool or command asks for it, and also under another name that links to it. For such a file
  **Hide** and **Refuse** are the same. You can work with it yourself in the terminal.

### In a workstream

- **In the chat of a workstream** a rule asks before your message is sent. The words wait in the box, and a card has **Send it as it is**, **Send it hidden** and
  **Cancel**. The same happens when you change a message that you sent.
- **A thread that waits for its turn** stands in the list with signs already. When it starts, a rule that asks does so in the chat of the thread.
- **A thread that comes from outside**, such as from an issue, from Slack or over the API, is looked at before it is made. When a rule refuses it, no thread
  starts, and whoever asked for it gets a sentence that says why.
- **A side question** and **a run at a set time** ask nobody: what a rule asks about stays hidden, and a run that a rule refuses is left out.
- **What you set up** stays as you wrote it: instructions, a goal, the text of an automation. Only a model gets it with signs.

### In the code editor

Suggestions while you type are asked for between two letters, so nobody is asked anything there. The model gets the code around the cursor
with signs. In a file that a rule names there are no suggestions, unless the rule only writes down, and the line above the code says so.

### In the quick chat

The chat that needs no workspace is looked at on Nexgile's servers, before a model gets your message and before it costs anything.

- Your message, with the documents in it, is looked at by every kind of rule, and what was said before in the chat once more. In the place of what a rule hides
  stands its sign, also in the list of your chats. The same value has the same sign in the whole chat, and another one in another chat.
- **A rule that asks** does so before anything is sent. Your words stay in the box. The card has **Send it as it is**, **Send it hidden** and **Cancel**. What you
  send as it is may go on for the rest of this chat.
- **A message that a rule refuses** stays in the box, with the rule and whom to ask above it.
- The chat is kept in your browser alone, as before. What was hidden is not in it.
- When the chat reads your code (Home, **Chat**, without a workspace), each piece of code is looked at as well before the model gets it. What a rule hides, asks
  about or refuses has a sign in its place there, because nobody can be asked in the middle. A file that a rule names is left out, and the answer says how many were.

### What Nexgile asks a model by itself

The wikis of repositories, the explanation of a pull request and the answers to questions about one, and proposals for an environment are written by a model
without a workspace. Each question to it is looked at first:

- A file that a rule names is left out, but for a rule that only writes down. The model hears at most its name.
- Nobody is asked there. What a rule hides, asks about or refuses has a sign in its place, and such a sign can stand in the text that the model writes.
- A subject and your own service are not asked: they are for what people write, and for rules of a workspace that say so.

### What is not seen

- **Pictures.** Nobody reads what stands in them. A file that a rule names is stopped by its name, a picture too.
- What is written so that nobody would recognise it, such as a number in words, a name in a code of your own, or a number of which each message has a half.
- A password that nothing says is one: "sign in as admin / …", or one made of words alone where it does not stand behind `PASSWORD=`. Own words find it.
- What the model answers. It can only write what it got, or what it made up. When the answer goes back to a model with the next message, it is looked at.
- Words that came to a model before the rule was made.
- A recording that you dictate goes to the speech service as sound. Its text is looked at when you send it.

## For all rules

- **Whom people ask** stands under each refusal, for example "the data protection desk, phone 4711".
- **What everybody may read:** the name of your own company, its addresses and phone numbers. `@example.com` stands for every mailbox of that domain. Rules for
  keys and for own words find them all the same.
- **Keep some words of what was found** is off at first. When it is on, the record shows the line around a find for 30 days. What was found is hidden in it too.

## The record

**What the rules found** says for each find which rule it was, how many different values, what came of it, where, in whose work and when. It is kept for 90 days, and it holds no
words unless you asked for them. Who makes, changes or deletes a rule stands in the audit log, without the words that the rule looks for.

## Your own checking service

Many companies have a service already that decides what may leave. Enter its address, how long it has for an answer, and what holds when it gives none:
the text does not go on, or it does. The address must be reached over the internet with `https`. A redirect is not followed.

Each text comes as one `POST` with JSON:

```json
{
  "type": "message.check",
  "organization": "0198c0de-0000-7000-8000-000000000001",
  "rule": { "id": "0198c0de-0000-7000-8000-000000000002", "name": "Own checking service" },
  "place": "message",
  "person": { "id": "0198c0de-0000-7000-8000-000000000003", "email": "mia@example.com" },
  "workspace": "0198c0de-0000-7000-8000-000000000004",
  "text": "Mail the invoice to [person 1 kfzqt]"
}
```

- `place` is `message`, `attachment`, `file`, `command`, `source`, `quick_chat` or `other`.
- `person` is `null` where nobody asked for the work, and `workspace` is `null` in the quick chat and in **Try it**.
- A text holds at most 1,000,000 characters. A longer one is not sent, and counts as if there were no answer.

Answer with the status 200 and one of these:

```json
{ "answer": "yes" }
```

```json
{ "answer": "no" }
```

```json
{ "answer": "changed", "text": "Mail the invoice to our customer" }
```

The same text is asked about once in ten minutes, however often it is looked at.

Any other answer, another status, and no answer in time all count as no answer. The list shows how long your service takes on average, and how often it failed.

**Check the signature**, so that nobody else can ask your service. The rule shows its secret once, when you make it. Each call has three headers of the
[Standard Webhooks](https://www.standardwebhooks.com): `webhook-id`, `webhook-timestamp` and `webhook-signature`. With one of their libraries it is one line:

```js
import { Webhook } from 'standardwebhooks'

const { text } = new Webhook(process.env.NEXGILE_SECRET).verify(body, headers)
```

After **New secret** both secrets sign for a day, so that you can change it without a gap. When you move the rule to another host it gets a new secret at once.

## How it works in a workspace

- The platform hands the rules out together with the sets of rules: signed, for each piece of work those that count for it, and kept beside the
  workspace, so that they hold after a restart and while the platform is away. The address of your own service is not among them.
- Every request of an agent to a model passes the key proxy of the runner (`apps/cloud-runner/src/key-proxy`), whichever agent and provider it is, because
  only there is the key put in. It looks at every text in the request (`apps/cloud-runner/src/message-rules`), on a thread of its own. A text that was looked at
  before is known, so of a long conversation only what is new costs time. A request in which nothing is found leaves byte for byte as it came.
- What a tool answers is looked at before that, as soon as it answered and before the chat keeps it: a command, a file, a source. The one place where an agent
  does not allow this is a failed command of the Claude engine. Its output is looked at too, and the request that brings it to the model gets what came out.
- A call of a tool is looked at before it runs. In a changed file the values stand again where the agent has signs, when that file has them already; a sign goes
  into no command, no search and no source, and into no file that never had its value.
- An agent writes down for itself what happened in a chat, in files beside the workspace. About a second after each turn the workspace looks at what is new in
  them, and takes out what a rule holds back. The instructions and tools that the engine for all models writes down there stay as it wrote them, because it
  compares them with today's; the request that brings them to a model is looked at like every other.
- Which value a sign stands for is known in the memory of that thread and nowhere else. What is kept in `message-rules.json` beside the workspace, so that each find
  is written down once, are digests that only this workspace can make. A new line of the record stands there too until it is on its way, without what was found.
- A subject and an own service are asked through the platform (`apps/cloud-runner/src/message-rules/asks.ts`,
  `apps/platform-api/src/modules/message-rules/runner-routes.ts`), which has the model's key and the service's secret. That happens where a text comes in: a
  message, an attachment and, for a rule that says so, a file or a result. The request to the model is then looked at for what a program finds.
- The checks are the same as those of agents (`packages/agent-runtime/src/content-checks`), and so is their quality: `accuracy.test.ts` measures it.
  `messages/__tests__/pieces.test.ts` measures 300 pieces of personal data and keys as they stand in messages, files and outputs, and 100 more texts with passwords.
- A workspace that runs a version of before these rules cannot hold them. The page names it, and it holds them after its next start.
- `runner_message_rules_seconds` says how long the look took, and `runner_key_proxy_requests_total` with the result `message_rules` how many requests it stopped.

## How it works in the quick chat

- `POST /api/v1/orgs/{orgId}/ai/cowork` looks first (`apps/platform-api/src/modules/message-rules/quick-chat.ts`). Where a rule had to do with the message, a line of
  the answer says so: `kept` with the message as the chat is to keep it, `asks`, or `refused`.
- The server keeps nothing of the chat. The first of these lines brings a key, and the browser sends it with each message. The letters of a sign are a digest of the
  value with this key, so the same value gets the same sign again without anybody having to remember it.
- What a person sends as it is, the browser names in its next messages by digests that only the server can make: of the chat, the organisation, the person and the
  value. It gets such a digest together with the line in the record, so nothing goes on as it is without one. One of another chat or person counts for nothing.

## Over the API

Everything on the page but **Try it**, the record and a new secret can be done with an API token that has the scope `rules:write` (**Settings**, **API tokens**):
`GET` and `POST /api/v1/orgs/{orgId}/message-rules`, `PATCH` and `DELETE /api/v1/orgs/{orgId}/message-rules/{ruleId}`, and
`PUT /api/v1/orgs/{orgId}/message-rules-for-all`.
