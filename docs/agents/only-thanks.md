# A letter that says nothing but "Thank you!"

Your agent has sent the money back, and the customer answers: "Thank you so much for your quick help!" Nobody has to do anything now. For a program it is one more letter, though:

- A run begins with it, a model reads it, and the customer gets an answer to their thanks.
- Or it comes while the run of the case still waits for a yes. Then somebody has to read it first, and a run that waits for [what comes later](came-again.md) stands still until they have.

So the Runtime looks whether a letter says anything else. It asks no model for that, it costs nothing, and the same letter gives the same answer every time.

## What counts as one

| Nothing but thanks | A letter like any other |
| --- | --- |
| "Thank you so much!" | "Thank you! And when does it come?": a question |
| "Vielen Dank für die schnelle Hilfe!", then a line "Viele Grüße", and below it a name, an address and a telephone number: that is the sender | "Thank you, it is 90 euros": a number |
| "Merci beaucoup, bonne journée" | "Yes, thank you", "Perfect, thanks" and "OK, danke": that can be the yes that you have waited for |
| "Hi Ben, thanks for letting me know 😊" | "👍" below a question: that can be a yes. [Below a letter that only tells something](only-a-sign.md) it counts as thanks |
| "Danke nochmal und einen schönen Tag noch" | "Thanks, but it is broken": words that are not known |

It knows the words in English, German, French, Spanish, Italian, Dutch, Portuguese and Polish. It is strict, because to miss a wish would be worse than to answer a thank-you. **One word that it does not know, and the letter is one like any other.** It is one too:

- **with a file**, or when the sender passes the mail of somebody else on,
- **with a title of its own:** "Cancel my order" above "Thanks!". "Re: Your order" is the title of your letter, and "[EXTERNAL]" before it is from [your mail server](warnings-above-a-letter.md),
- **when your letter asked something.** Below "Shall we send it to your new address?" a mere "Thanks!" can be a yes. That is known where [the old mail comes along](old-mails.md), or where the letters come as a list. "Any questions? Write to us." asks nothing,
- **when something else comes with it:** another amount, a day, a tick, a word in another field. The number of an order, a name and an address ask nothing.

## It comes for a case that has its run

Nothing has to be switched on. It is kept with the run like [everything that comes later](came-again.md), and on the page of the run stands with it: "It says nothing but thanks. Nobody has to read it." Beside that:

| Otherwise, when something comes later | A thank-you |
| --- | --- |
| Whoever says yes has to have read it | The yes counts |
| A yes that waits for its time, or for a second person, counts no more | It stays |
| With `open: wait` the run stands still | The run goes on |
| With `over: begin` a new run begins | None does |
| The page **Problems** counts it until somebody has read it | It is not counted there |

What came before it stays as it is. When a customer writes "it is 90 euros" and an hour later "thank you", whoever says yes still reads the 90 euros first.

What a person of your company enters for a case by hand is never taken for a thank-you: they have a reason.

## It would begin a run

That is for the package to say, at the start:

```yaml
triggers:
  - id: mail
    kind: app
    connection: mailbox
    start: mail-came
    version: "4"
    input: { mail: "${output.mail}", text: "${output.text}", older: "${output.older}" }
    thanks: nothing
```

With `thanks: nothing` no run begins. The mail stays in the mailbox as it came, and the page **Starts** of the [Console](console.md) says how many such letters came and when the last one did. Of a mail the whole mail counts, also the files and the title that your workflow does not take. It works at starts of the kinds `app` and `event`. At an [address for events](event-addresses.md) the letter stands in the list with "only says thanks", and **Take again** begins a run with it all the same.

Without it, or with `thanks: begin`, a run begins as with every letter. Then its agents hear that nobody asks for anything, so they write no answer unless their instructions say that they do.

**When to write it.** Write it for a mailbox to which customers answer. Leave it out when a thank-you is what you look for, such as in a workflow that counts praise.

## What it does not do

- **It does not read between the lines.** "Thanks for nothing" has a word that it does not know in this place, so a run begins. So it does with "Thank you, you can imagine how I feel."
- **It does not know what you have asked elsewhere.** When your question went out by another way, such as by phone, "Thanks!" says nothing about it here.
- **In a [conversation](conversations.md)** somebody who says thanks gets an answer, as people do it.
