# Not at night

An agent works at any hour. The night run finds at 03:10 that a delivery is late, and the agent does what it was told: it sends the customer a text message. A telephone rings on a bedside table. Nobody has done anything wrong, every check has passed, and a person who was asked at midnight has even said yes. It is still a mistake, and one that the company hears about from its customers.

An administrator can say from when until when agents of an area may make a telephone ring. What is ready at another hour waits until then and goes out by itself. Nothing fails, nobody has to be asked again, and no package has to be changed.

Until somebody says it, everything goes out as soon as it is ready. In an area in which agents write to telephones, say it before you start.

## Say from when until when

In the Console under **People and keys**, **Not at night**, or in the settings file:

```yaml
areas:
  support:
    timeZone: Europe/Berlin
    features: [flows]
    nightRest:
      hours: "08:00-20:00"
      freeDays: [sun, holidays]
      always: [sign-in-codes, on-call/warn]
      numbers: ["+49 170 1234567"]
```

| Field | What it says |
| --- | --- |
| `hours` | From when until when, on one day. Without it nothing waits |
| `freeDays` | The days on which nothing goes out: `mon` to `sun`, and `holidays` for public holidays. Left out: Sundays and public holidays. `[]`: none |
| `emails` | `true`: the same counts for emails to people outside of the company. An email wakes nobody, so without it they go out at any hour |
| `always` | What may go out at any hour: a package, or one action of it as `package/action`. For a code that somebody waits for, or a warning that cannot wait |
| `counts` | Actions that reach a telephone without having its number, because the other system looks it up |
| `numbers` | Telephones that may ring at any hour, such as the one of whoever is on call |

A change holds within five seconds, also for what waits already: what may go out with the new rule goes out at once. A package cannot make the rule looser. It is one rule for the area, and only an administrator lets an action out of it. An operator can [send a single message at once](#what-you-see-meanwhile). The page lists the actions of your packages that look as if they reached a telephone, so nobody has to know how an action is called.

## Whose clock

The clock where the telephone is, not the one of your office. The first digits of the number say the country: `+81` is Japan, and 20:00 in Berlin is four in the morning there.

- **A country with several clocks**, such as the United States, Brazil or Indonesia: a time that is right under all of them. A mobile telephone keeps its number when its owner moves, so the digits behind `+1` say nothing certain about New York or Los Angeles. `08:00-20:00` is then 11:00 to 20:00 in New York, which is 08:00 to 17:00 in Los Angeles. Hawaii, Alaska and Newfoundland have digits of their own and their own clock.
- **Several telephones in one message:** a time that is right for each of them.
- **A number without its country**, such as `0170 1234567`, and a chat: the clock of the area. Let your systems give numbers with their country.
- **Public holidays** are those of the country in the number, and by the calendar there: when it is the 1st of January in Tokyo, it is still the 31st of December in Berlin. Where a country has holidays of its regions, such as Germany, only a day that is free everywhere counts, unless the country is the one that [the area names itself](approvals.md#only-while-people-work) (`workingTime.holidays`): then that region counts. Of a country whose holidays the program does not know, only the days of the week count.
- **When the clocks change**, 08:00 stays 08:00.

Some islands with few people have a clock of their own that no number says, such as Galápagos and Easter Island. There it can be an hour or two too early or too late. Whoever travels has the clock of the place where they are, and nobody here knows that.

## What makes a telephone ring

- **A text message, a call, WhatsApp:** each action of your own systems that has a telephone number in a field which says who gets it, such as `to` or `phone`, and whose name or title says that somebody hears of it. That you write down a call, save a customer with a telephone number or make a draft reaches nobody and waits for nothing.
- **A chat with one person** of the [ready connections](ready-connections.md): Telegram, and direct messages of X. A group in Telegram and a message without a sound (`quiet`) do not wait.
- **An action that you name** in `counts`.

Slack, Microsoft Teams and other programs of the company have their own hours of rest, which each colleague sets there, so nothing waits for them.

## What does not wait

- **The answer to somebody who has just written.** When what came in at 23:04 says that it is from this number or chat, the answer goes out within the next 30 minutes. Whoever writes at night is awake.
- **What a visitor asks for** in [the window on your website](public-agents.md): they sit there and wait for the code.
- **What a person does themselves**, such as trying an action or taking something back. They know what time it is.
- **Tests of a package**, so that they have the same result at every hour.
- **An email to your own people**, also when `emails` is on.

## What you see meanwhile

- **The run waits**, in the list and on its page: "Ready since 23:04. It goes out on 5 January 2027 at 08:00, so that it wakes nobody". Its story says why: "It is too late for today in Berlin." It waits over a restart of the program and costs nothing meanwhile.
- **Whoever is asked for a yes** reads it above the buttons, and on the card in Slack or Teams, before they decide: after a yes of now it goes out in the morning. They need not stay up for it, and the yes holds until then. This is also so for a [yes for later](approvals.md#a-yes-for-later) whose time is in the night.
- **"Send it now"** stands on the page of the run for operators and administrators, for the one message that cannot wait. It asks for a reason. That message alone goes out, with everything else looked at as always, and what other runs have ready still waits. Who it was and why stands in the record. What still waits for a yes cannot be sent that way.
- **"We come tomorrow" is wrong in the morning.** The agent hears that before anything waits and [writes the day with its date](days-that-move.md). What a step of a workflow sends, a person reads first.
- **Everything is looked at once more in the morning**: the limits, the stops, [the data behind it](observations.md) and what somebody has said no to. When the customer has paid meanwhile, the reminder does not go out.
- **The page "Not at night"** says how many wait now, and when the next one goes out.

When the time of the run is over before the morning, nothing waits. The step gets the refusal `not_at_this_hour` with the time at which it could go out, and the agent, or what the workflow does when a step fails, decides what comes instead. In a conversation the agent hears the same, so that it can say "I will write to them tomorrow at eight" and does not leave the person without an answer. Agents of other kits that work through the [open door](open-door.md) get the same refusal with its time and ask again then.

## What this does not do

- **It is no law.** For advertising, many countries have hours of their own, such as [the United States](https://www.ecfr.gov/current/title-47/chapter-I/subchapter-B/part-64/subpart-L/section-64.1200), and some have a break at noon or want a consent first. Take hours that are right for you, and ask whoever knows your law.
- **It does not count.** What was ready at night for the same customer goes out together in the morning. [How many messages one person gets](messages-to-one.md) is a rule of its own, and it counts them then: of the fourth one a person is asked.
- **It does not look into the other system.** A service for newsletters that you start at 15:00 and that sends until three in the night does so.

Somebody who has written "only after 5 pm" is called at that time, and that is looked at in every area, with or without this rule: ["please do not call me, I am at work"](how-to-reach.md).

## For developers

`GET /api/v1/areas/{area}/night-rest` says the rule, whose clock counts where no number says it, what the packages can send, and how many wait. The rule itself is the setting [`nightRest`](area-settings.md). The record has `action.put_off` with the time, the reason (`early`, `late`, `day`, `holiday`) and the clocks that counted, once for each time. In the answer of a run, `waitsFor` has an entry `time` with the key `not_at_this_hour`, and an approval has `notNow`. `POST /api/v1/areas/{area}/runs/{run}/let-out` with the `id` of that entry as `step`, and a `reason`, sends it now; the record then has `action.let_out`.

The [gateway](gateway.md) looks at the hour right before the data behind the action, after everybody has said yes. The code is in `packages/agent-runtime/src/night-rest`: `places.ts` (number to clock), `reaches.ts` (what makes a telephone ring), `rule.ts` (may it go out now, and when), `look.ts` (all of it together).
