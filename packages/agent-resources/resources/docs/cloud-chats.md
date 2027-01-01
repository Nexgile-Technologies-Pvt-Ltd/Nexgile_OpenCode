# Work from a chat

This page is for Nexgile Cloud. It says how to give the agent work from **Slack**, follow it there, and answer it, without
opening the app.

**Screens on this page:** a message and its answers in Slack, the bot's own page there, and **Settings, Chat programs**.

An Owner or Admin connects Slack once. If you do not see **Chat programs** in the settings, your organisation does not have it.

## Connect your account

The bot does nothing for an account of which it does not know whose it is. The first time you write to it, it sends you a link in
your own chat with it:

1. Open the link and sign in as always. The page says which account is about to become yours.
2. It shows a number of six digits. Write it to the bot, in your own chat with it.

From then on you work there with your own rights, never with more. Write `unlink` to the bot to end it.

## Give it work

| You do | What happens |
|---|---|
| Write "@nexgile repair this" below a message | The bot reads the messages above it in the same thread, with their pictures, and begins |
| Choose **Work on this** in the menu of a message | The same, for this one message |
| Write to the bot in your own chat with it | It begins, and no mention is needed |
| Write `/nexgile` and the task | It begins, and answers in your own chat with it |

**One conversation is one thread.** Write the next thing below the same message, and the same work goes on. The bot reads what is
written below a task of its own. It does not read the rest of the channel.

The first time in a channel, the bot may ask in which repository it should work. Press the button with its name.

## Follow it

One message says how it stands, and changes while the work goes on. A new message comes only when the thread needs you, when it
is finished, and when it failed. The last one has the report and a button for the pull request. You review and merge it as always:
the bot never merges.

**The bot's page.** Choose the bot in the list on the left, then **Home**. There you see what waits for you, what works, and what
was finished in the last seven days.

## Answer it

- **A question** comes with its suggestions as buttons, and with **Write an answer**. What you write below counts as the answer too.
- **An approval** comes with **Approve once**, **Allow for this thread** and **Deny** when the channel may show code. Otherwise the
  bot says that it is answered in the app, with the link. Writing "yes" approves nothing. A merge, a push to the main branch, a push
  by force and the end of a branch are always approved in the app, also after **Allow for this thread** here.
- **In the app.** Open the thread with **Open in Cowork** and go on there. The conversation in Slack says that somebody answered in
  Cowork, and shows the words only when the channel may show reports.

## Words that the bot knows

Write one of them alone, below a task or in your own chat with the bot:

| You write | What happens |
|---|---|
| `help` | What the bot understands |
| `status` | How the thread stands |
| `stop` | The thread ends. What it did stays in its branch |
| `new` | Something new begins in the same conversation |
| `repo owner/name` | The repository for new work in this conversation |
| `link`, `unlink` | Connects your account, or ends that |

## When something goes wrong

| What you see | What to do |
|---|---|
| The bot says nothing | Is it in the channel? Write `/invite @nexgile`. Else an Owner or Admin looks at **Settings, Chat programs** |
| "Connect your account first" | Open the link in your own chat with the bot. No link there? Write `link` to it |
| "In this channel I take work only from some people" | An Owner or Admin chooses who may start work in a channel |
| You changed a message and nothing happened | The bot has the words that you sent first. Write a new message |
| A channel shows only a state and a link | Another company reads the channel too, or an Owner or Admin chose it. Open the link |

For anything else, [Get help with Cloud](./cloud-help.md).
