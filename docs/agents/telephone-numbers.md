# The right telephone, in the right country

A customer writes "my number is 0171 2345678". The service that sends the text message wants it with its country, so somebody has to put `+49` in front. When an agent puts `+44` there, the message with the name, the order and the code goes to a stranger in the United Kingdom, and nothing in the row of digits shows it. Three more things cannot be seen either:

- **One digit is wrong.** A model writes a number digit by digit, as it does with an [address](who-gets-it.md).
- **It costs money.** `0900` in Germany, `09` in the United Kingdom and a satellite telephone cost whoever calls them, sometimes some euros a minute. Somebody who writes such a number into your form, or two hundred numbers of a far country where they earn on each message, lives from that. Who sells telephone services calls it [SMS pumping](https://www.twilio.com/docs/glossary/what-is-sms-pumping-fraud).
- **Nobody reads it.** A text message to a telephone at the wall goes out, costs its price, and no one hears of it.
- **It is paid for more than once.** One dash in a text message can make three of it: see [as it arrives](as-it-arrives.md#how-many-messages-a-text-is).

The Runtime looks at each number before anything goes out. What an agent makes of a number is looked at without that anybody switches it on. Which countries are reached is yours to say.

## What the agent has made of the number

Each telephone number that an agent gives to an action that reaches a telephone has to stand in something that it had for this work: what people wrote, what the systems answered, a document, its instructions. It may stand there in any way in which people write one: `+49 (0)171 / 234 56 78`, `0049171…`, `(415) 555-0134`, or in the digits of another script. Then it goes out, and nobody is asked.

| What is odd | What the agent hears |
| --- | --- |
| The number was read without a country, and nothing says that it is the one that the agent has put in front | What it has read, which country that is, and the number that is meant most likely |
| The number was read with another country | The same |
| It says no country, and by what stands beside it in the text it is not one of here | The country that stands beside it |
| It was read nowhere, such as with two digits changed | The one that is nearly the same, when there is one |
| It is a landline, and the action sends a text message | That nobody reads it there. It can take the mobile number of the same person, or call |

Nothing has happened then. In most cases the agent takes the right number now. When it sends exactly the same once more, a person decides, and reads above the buttons what the agent has read and which country it has taken. The button "No, take +491712345678" gives the agent the right one.

**In a workflow** the agent often only finds the number, and a later step sends the message. It hears the same when it gives its answer, and whoever is asked before the later step reads it. About a number that the workflow itself has nobody is asked for this reason.

### The country that stands beside it

A number without a country is not wrong, and often the text says the country. The Runtime takes it in this order:

1. **In the same record**: `"phone": "0664 1234567", "country": "AT"` is a number in Austria, also when your area is in Germany. In a list of customers only the record of this one counts.
2. **In the same letter**: a line that ends with a country, such as "1010 Wien, Austria", or the other numbers in it that say one.
3. **In the instructions of the agent**, when they say it: "Our customers are in Austria. Put +43 in front of each number."
4. **Where a number without one is at home**, as the area says.

## Where a number without a country is at home

Say it under **People and keys**, "Which telephones agents reach". Then agents read it before they begin: "A telephone number without a country belongs to Germany (+49)". They need to guess none, and your own actions can take a number as people write it.

As long as nobody has said it, the country of your [public holidays](approvals.md), or else of the clock of the area, is taken to judge a number. Agents are told nothing then, because that is only likely.

## Which countries agents reach

On the same card, name the countries in which your customers are. What holds for a number of another one is yours to choose:

- **A person decides** (the usual). They read: "It reaches a telephone in a country that this area has not named: Comoros (KM)."
- **Nothing goes out.** This is right where a form of your website starts the work. Two hundred numbers of a far country bother nobody then, and cost nothing.

The country of a number without one always belongs to them. As long as nobody has named any, every country is reached. This holds for agents and for the steps of workflows, for text messages, WhatsApp and calls. It does not hold for a number that is only saved, such as in the record of a customer, and not for what a person does themselves.

**Numbers that cost more than an ordinary call** are asked about in every country, also when you have said nothing. Here too you can say that nothing goes out. The hotline of a supplier that has such a number goes on the list "Numbers that may be reached all the same".

## What whoever says yes reads

Below the values of each request that reaches a telephone one line says what the digits do not: "To: telephone, Germany, mobile. The number is from “Look up an order”." So they see at once when a number comes from a letter and not from your system. The same stands on the card in a conversation and in a [chat program](approvals.md#in-a-chat-program). Two hundred numbers of the same country are one line.

## What stays with you

- **A number that is right, and belongs to somebody else.** The agent has read two customers and takes the other one. [Something of somebody else](of-somebody-else.md) and [one of several](one-of-several.md) are checks of their own.
- **A number that is wrong in your own data**, or that somebody has given up. No one can see that from the digits.
- **A landline in a step of a workflow.** Nobody is asked, because some services read a message aloud there. Whoever says yes for another reason sees that it is a landline.
- **Numbers in words** ("zero one seven one"), and in a picture or a scan that only the model sees.
- **Mobile or landline** cannot be told from the number everywhere. In the United States and in Canada both look the same, and the line says nothing about it.
- The plans of numbers change. They come with each release of the Runtime, and a new kind of number that it does not know is asked about by nobody.

[At which hour](night-rest.md) a telephone may ring, [how many messages](messages-to-one.md) one person gets and [who wants none](said-no.md) are rules of their own.

## For developers

`GET /api/v1/areas/{area}/telephones` says what holds: `home`, `usualHome` (what is taken as long as nobody has said it), `countries`, `beyond`, `costly`, and how many numbers are let out of it. The rule itself is the setting [`telephones`](area-settings.md):

```yaml
areas:
  help-desk:
    telephones: { home: DE, countries: [DE, AT, CH], beyond: refuse, costly: refuse, numbers: ["+49 180 1234567"] }
```

An approval has `phones`: the field, the country by ISO 3166, the kind (`mobile`, `landline`, `costly`, `satellite`), whether the country is only the one of the area (`isHome`), and who has said the number. What is odd about one stands in `unread`, with `phone`. The [gateway](gateway.md) refuses with `odd_phone`, which is only a word to the agent, and with `phone_not_allowed`.

Which action reaches a telephone is read from its names and fields, as for the [hours](night-rest.md#what-makes-a-telephone-ring). The code is in `packages/agent-spec/src/telephones` (numbers and how they are read, without a service outside and without a library) and `packages/agent-runtime/src/telephones`.
