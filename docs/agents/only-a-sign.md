# Somebody answers with 👍 and nothing else

Your agent writes: "We come on Friday at 10. Is that fine for you?" Anna presses 👍 below it, on her phone or in her mail program. She has written no word. What arrives looks different from one program to the next:

| Where she presses it | What arrives |
| --- | --- |
| Gmail | A mail: "👍", and below it "Anna Hill reacted via Gmail". Nothing says below which letter |
| Outlook, when you are not with the same Exchange | A mail: "[like] Hill, Anna reacted to your message:", and below it your whole letter |
| An iPhone, as a text message | `Liked “We come on Friday at 10. Is that fine for you?”` |
| A phone with Google Messages | `👍 to “We come on Friday at 10. Is that fine for you?”` |

In the last three stand **your own words, and they look like Anna's**. A program that reads `Liked “I have sent you the EUR 900 back”` takes it for a letter of Anna in which money was sent back. And an agent that reads only "👍" knows neither the question nor what it is a yes to.

So the Runtime looks for such a sign. It asks no model for that, and nothing has to be switched on.

## What you get

**In a mail of a [ready connection](ready-connections.md)** the sign is the text, and your letter stands below it with [the older mails](old-mails.md):

```json
{ "text": "👍", "older": [{ "head": "service@example.com wrote on 2027-01-02T09:12:00Z:", "text": "We come on Friday at 10. Is that fine for you?" }] }
```

- Outlook sends your letter along. For a sign from Gmail the connection looks your letter up in the mailbox, by the number to which the mail answers. It takes only a mail of the same conversation. When there is none, `older` is empty.
- `[taken back: 👍]` says that it was pressed and is gone again. `[a sign without a word]` says that the program does not tell which sign it was.
- The small file that Gmail puts beside the sign for other programs is not in the list of the files.

It is so in `read-mail` of [Gmail](google-workspace.md) and [Microsoft 365](microsoft-365.md) and in the start `mail-came`, in the versions that give a mail in parts. The other systems of customers that give a mail in parts split what Outlook sends in the same way. They do not look up a letter that did not come along.

**In any other text** that comes in, such as a text message in an [event](event-addresses.md), the text stays as it came. What looks for dangers, promises, days, wishes and the like in a letter leaves your own words out.

**In a saved mail** (`.eml`, `.msg`) "👍" is the text. Such a mail was read as an empty one before.

## What an agent hears

When what it works on holds such a sign, it reads in its instructions:

- **Whose words they are.** What stands in quotation marks beside the sign is not Anna's. It is no proof of what you have written either, because the text comes from her phone and anybody can type it.
- **What the sign can say.** 👍 is a yes only where your letter asked one thing that can be answered with yes or no. Below "Friday or Monday?" it chooses no day. ❤️ is friendly, and leaves a question open. 👎 is a no without a reason. ❓ says that something is not clear. What 😂 means, nobody knows.
- **That it is not enough for everything.** Before a payment, an order, a cancellation or anything else that nobody can take back, it asks for it in words.
- **When nobody waits for an answer:** where your letter asked for nothing.

An agent that reads the mail itself with `read-mail` hears the same with the answer.

## Nobody has to read each of them

Below "Your parcel is on its way." a 👍 says only that somebody has read it. So it counts as [a letter that says nothing but thanks](only-thanks.md): whoever says yes need not read it first, and with `thanks: nothing` at the start of a workflow no run begins.

It counts as that only when all of this is so:

- It is 👍, 👌, ✅, ❤️, 🎉 or another sign that is friendly, and it was not taken back.
- The letter below is known, whole, and **wants no answer**: no question, no "please confirm", no "let us know". "If you have any questions, please write to us" wants none.
- Nothing else came with it, such as a file or a word.

In every other case it is a letter like any other.

## In your own letters

**Ask for one thing** when you want to be answered with 👍: "Shall we come on Friday at 10?" With two days or two questions in it, somebody has to ask again. **When the answer has to hold,** such as for a cancellation, say so in the letter: "Please answer with the word yes."

## What it does not do

- **Inside one company with Microsoft 365 no mail comes at all.** Exchange writes the sign at the letter in the mailbox of whoever wrote it, and in no mail. An agent does not see it there.
- **It knows the words of phones in eight languages:** English, German, French, Spanish, Italian, Dutch, Portuguese and Polish. The English ones, most of the French and Spanish ones and two German ones are as people have shown them to others. For the rest it knows the words that stand below the same buttons, in the forms that are likely. In another language the text stays as it came, and an agent reads the quotation marks itself. Signs from Gmail and a bare 👍 are known in every language.
- **It does not know whether the words beside the sign are really yours.** When an amount or a promise depends on them, read the letter that was really sent.
- **Slack, Teams and the chats** of a Runtime are not meant here. A sign that somebody types in a [conversation](conversations.md) stands there below what it answers.
- **It was tried with mails as the documents of Google and Microsoft show them,** and with no real mailbox.
