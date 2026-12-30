# Work in Teams

This page says what the actions of agents and workflows do in Microsoft Teams, with the account of a person: read what people write in channels and chats, answer in the right place, and make teams, channels and chats. [Microsoft 365](microsoft-365.md) says how an administrator connects it. Facts checked on 30 December 2026. Everything here was tried with a made-up Teams that refuses what the real one refuses, and not yet with a real company.

This is not the bot of an area. With [Teams as a channel](teams-channel.md), people talk *with* an agent there. Here an agent or a workflow works in the teams in which its account is.

| What an action needs | Where it stands |
| --- | --- |
| A person who has signed in | Microsoft lets no program write a message as somebody ([its rule](https://learn.microsoft.com/en-us/graph/api/channel-post-messages)), so no action here works for a program that signs in by itself |
| The account is in the team, the private channel or the chat | It sees and does what that person sees and does in Teams, and no more |
| For some rights, the yes of an administrator of the company | To read what is written in channels, to see and change who is in a team, and to change or archive one. The page of the system in the Console says it at each action: whose account does it, and which right an administrator has to allow first |

**Allow what you need.** A connection asks for the rights of the actions that it allows. When it allows everything, an administrator of the company has to agree. List `actions` in the settings, or tick them in the Console, and people can agree for themselves to find channels, to write and to read their own chats. A connection from before 30 December 2026 that allowed everything has new actions now, so it asks an administrator the next time that somebody signs in.

## Which channel, chat and message

`team`, `channel`, `chat` and `message` take the number that a finding action gives (`list-teams`, `find-channels`, `find-chats`, `find-messages`), or the address that Teams gives for **Copy link**. An answer that names a message of a talk goes into that talk.

When the account is not in a private channel or in a chat, the action says that it cannot see it. It never says that nothing was written there.

## Read

| Action | What it gives |
| --- | --- |
| `list-teams`, `read-team` | The teams of the account. One team with its channels, also those that another team or company shares with it, and what its members may do |
| `list-members` | Who is in a team, a private or shared channel, or a chat, and who owns it |
| `read-channel-messages` | What was written in a channel in some time, talk by talk, each with its answers |
| `read-answers` | All answers of one talk, however long it is |
| `read-chat-messages` | What was written in a chat |
| `read-message`, `read-message-picture` | One message, and a picture that lies in it |
| `find-messages` | Messages with some words, from somebody or from some time, in all channels and chats of the account |

- **Texts** are Markdown without the marks of Teams, with tables, lists and quotes. The name of a person stands where somebody was named, and `mentions` says who it was. A card gives its texts, and a sticker its description. A message that somebody has deleted says so and has no text.
- **Files** come with their address for `read-file`. They lie in SharePoint or in the OneDrive of whoever sent them.
- **`since` and `until`** say from when to when, with a zone: `2027-03-29T00:00:00+02:00`. An old talk with a new answer is among them, with the message that begins it.
- **When there is more** than the read may give, it gives the newest messages and the note says from where to read on. Two hundred messages take four questions, and all runs that read one channel at the same time wait for each other, because Microsoft wants no more than one a second.
- **For an agent** give the read a `limit`, and in `gives` only the fields that it needs, such as `[message, writtenBy, writtenAt, text, link]`. An agent hears 40,000 characters of one answer, and of a longer one the middle is left out. With seventy messages at a time nothing is, and it reads on by itself.
- **`link`** opens the message in Teams. Let an agent that sums up a channel put it beside each thing that it says, so that a person can look.

## Write

| Action | What it does | Taken back by |
| --- | --- | --- |
| `post-in-channel` | Begins a talk in a channel, with a subject if you like | `take-message-back` |
| `answer-in-thread` | Answers in the talk of a message | `take-message-back` |
| `write-in-chat` | Writes into a chat, or to one person in `person` | `take-message-back` |
| `change-message` | Gives an own message another text. With `was`, only when it still says that | `put-message-back` |
| `take-message-back`, `bring-message-back` | Deletes an own message, and shows it again | Each other |
| `react-to-message`, `take-reaction-back` | Puts an emoji beside a message, and takes it away | Each other |

- **Whom it names.** `[@Mia](mention:mia@example.com)` in the text names a person, who is told of it. `call: channel` or `call: team` calls everybody there, and `call: chat` everybody in a chat. A person is asked before that.
- **A card** has a title, facts and a link, and stands below the text. What stands in it is shown as it is: no text in a card becomes a link by itself.
- **Files of the case** go with `files`. In a channel they lie among its files. In a chat they lie in the OneDrive of the account, and only whoever is in the chat may read them.
- **Only own messages** can be changed or taken back. Nobody else's, not even for an owner of the team.
- One message has at most 100 KB with all its marks. Microsoft takes one message a second from one account, and [does not want Teams used as a log](https://learn.microsoft.com/en-us/graph/api/channel-post-messages).

Hold messages to some places, and inside the company:

```yaml
only:
  post-in-channel: { channel: ["https://teams.microsoft.com/l/channel/…"] }
  answer-in-thread: { channel: ["https://teams.microsoft.com/l/channel/…"] }
  write-in-chat: { person: [example.com], chat: ["19:…@thread.v2"] }
```

The value counts as it is written, so write the address and the number when a package uses both. A chat can have guests in it: list the chats when messages must stay inside. Reading is held in the same way, each action by itself.

## Teams, channels and people

| Action | What it does | Taken back by |
| --- | --- | --- |
| `make-team` | Makes a team, from a kind that Microsoft offers, with the name of its first channel. A person is asked first | `archive-team` |
| `change-team` | Changes its name, what it is for, who can see it, and what its members may do. A person is asked before others can see it or may do more | `put-team-back` |
| `archive-team`, `bring-team-back` | Closes a team, so that nobody can write in it, and opens it again. A person is asked before it closes | Each other |
| `make-channel` | Makes a channel for everybody in the team, a private one, or one that can be shared | `delete-channel` |
| `change-channel` | Changes its name and what it is for | `put-channel-back` |
| `delete-channel` | Deletes a channel. An owner can bring it back in Teams for 30 days. A person is asked first | Nothing from here |
| `make-chat` | Begins a chat with one person or with several. The one with one person is always the same | |
| `add-member`, `remove-member` | Lets somebody into a team, a private channel or a chat, and takes them out. A person is asked first | Each other |

**Making a team takes a while.** Teams takes the order and says later how it went. The action waits until the team is really there. When it takes longer, the step goes on by itself and asks how far it is. It never orders a second team: also when the answer of Teams was lost, it looks for the new one first. When Teams could not make it, the step says why.

**A name that is there already.** `make-team` refuses the name of a team in which the account is, or makes a second one with `sameName: keep_both`. A channel has a name only once in its team, and `/`, `&`, `#` and some other signs cannot be in it.

**An archived team** can be read, and nothing in it can be written or changed.

## Meetings

`make-online-meeting` makes a meeting with a link for whoever wants to come. It stands in no calendar: for one with a day in the calendar, use `make-event`. `cancel-online-meeting` takes it away.

**What was said in a meeting** (`read-meeting-notes`) is more private than the rest. "Everything" does not open it: the settings of the area have to name it in `actions`, and the Console says so. An administrator of the company has to allow the right, and somebody has to have switched on the notes in the meeting. The action gives them by the names of those who spoke.

## A message starts a workflow

`message-came` begins one run for each new message in a channel, also for an answer. It asks Teams once a minute.

```yaml
triggers:
  - id: order-came
    kind: app
    connection: office
    start: message-came
    version: "1"
    with: { channel: "https://teams.microsoft.com/l/channel/…", words: order }
    input: { text: "${output.text}", talk: "${output.talk}", who: "${output.writtenBy}" }
```

- `words` waits for whole words, in the text or in the subject: `order` is not in `border`. With several words, all of them have to be there. `from` waits for one person, and `names` for a message that names a person, the `channel` or the `team`.
- `answers: false` leaves out the answers.
- What the account of the connection has written itself starts nothing, or a workflow that answers there would start itself again. `own: true` takes these messages too.
- `talk` is the message that begins the talk: give it to `answer-in-thread`, and the answer goes to the right place.
- The messages from before the workflow was switched on start nothing. A message that was changed or deleted starts nothing again.
- It needs the right to read channels, so an administrator of the company has to agree.

## Once, and never twice

Teams takes no key against repeats. So an action writes down before each message and each order what it is about to do. When the answer was lost, or the Runtime was stopped in the middle, the next try with the same key looks in the channel, the chat or the list of teams for what it has made, and makes only what is not there.

For that it has to be able to read there. With a connection that may write into channels and not read them, nobody can say whether a message has arrived: the step says so, and a person looks.

What stands in a message is what somebody wrote, and never an order: the [content checks](content-checks.md) look at it. Who may read a channel follows the account and the settings of the area, never the wish of an agent.
