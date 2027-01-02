# Alerts: somebody is told when agents fail, cost too much or get worse

The Runtime tells people itself, without a system for monitoring: by email, in Microsoft Teams or Slack, and with a signed call to another program such as an on-call service. An administrator says on a page of the Console when, whom, and by which way. Everybody else in the area sees what was told, and one of them says "I take it".

This part is off until an administrator [turns it on on the page **New parts**](new-parts.md#turn-a-part-on-and-off), or the settings file names it for an area:

```yaml
areas:
  finance:
    features: [alerts, settings]   # "settings": administrators change alerts in the Console
```

Nobody is told anything before the first alert is there. The page proposes eleven that are useful in most areas, and **Turn on all 11** makes them. For customers with Prometheus there are also [rules](telemetry.md#charts-and-alerts). Where both ask the same, both have the same numbers.

## Setting one up on the page

**Alerts** stands in the menu of the area. On the left are all alerts with a switch, whom each tells, and when that was the last time. Below is what was told in the last seven days. Press the name of an alert, or **New alert**, and its form opens beside the list.

1. Choose what the alert asks. The numbers that stand there are good ones to begin with.
2. Switch on whom it tells: an email, a chat, a webhook, or several of them. A way that stands below another one can wait until that one does not work.
3. Press **Send a test**. Below each way stands whether it arrived, or why not. Nothing is saved before.
4. Press **Keep** and write a reason, for the record.

A form that nobody has kept yet stays while you look at another page of the Console. Only the address of a chat has to be typed again, because it is a secret. When somebody else changes the same alert meanwhile, the page says who, and nothing is written over without a word.

**When an alert comes,** open the link in the message. The page says what is wrong, since when, who was told and whether it arrived, and leads to the place where you can repair it. Press **I take it**, and everybody sees that you look after it.

**Everything that was told** lists the last ninety days, with a search by the name of a connection, a package, an agent or an alert.

## What an alert can ask

| Kind | There is a cause when | Needs the part |
| --- | --- | --- |
| `runs_failed` | More than `percent` of the runs that ended `withinMinutes` failed or came too late, and at least `atLeast` of them. A run that a person canceled does not count | |
| `run_slow` | A run works for longer than `seconds`, without the time at which it waits for a person | |
| `cost` | The models have cost more than `usd` US dollars on this day or in this month (`per`) | [`usage`](usage.md) |
| `budget` | A budget, or any of them, is used up to `percent` | [`budgets`](budgets.md) |
| `score` | The score of an agent is under `under`, on average of the last days with enough judged runs. The message says how many days these are: the page Quality has the average of a week beside it | [`quality`](quality.md) |
| `finding` | A [judge](judges.md#how-bad-a-finding-is) finds something in the real work of an agent that is at least as bad as `from`: `critical`, `high`, `medium` or `low`, which is what counts without it. [More below](#a-judge-finds-something-bad) | [`quality`](quality.md) |
| `rule_found` | A [rule for texts](checks-by-a-model.md#what-the-rules-have-found) finds something that is at least as bad as `from`: `critical`, `high` (which counts without it), `medium` or `low`. With `rule` one rule alone. [More below](#a-rule-finds-something-in-a-text) | [`organization_rules`](content-rules.md) |
| `connection_away` | A [connection](connections.md) does not answer, or does not take our sign-in | [`connections`](connections.md) |
| `model_away` | A model that somebody has asked [does not answer](models.md#when-a-model-does-not-answer), is too slow, takes no more requests, does not take our key, or is not there any more. Runs do not fail then, they [wait](agent-step.md#a-model-that-is-away): without this alert nobody hears of it | |
| `model_changed` | [Another model answers behind the same name](models.md#another-model-behind-the-same-name): its maker or its cloud has changed it, and nobody here has. It is told once for each change | |
| `approval_waits` | An [approval](approvals.md) waits for a person | |
| `schedule_late` | A schedule should have started a run | |
| `tries_over` | A run that [is tried again](tries.md) went well at no try, or a person has to go on with it. It is told once. An area that has no alert of this kind sends its operators an email | [`schedules`](schedules.md) |
| `calls_wrong` | A schedule that [calls a web address](schedules.md#call-a-web-address) went wrong as often in a row as it says itself, or a call took longer than it says. It is told once until a call goes well again. An area that has no alert of this kind sends its operators an email | [`schedules`](schedules.md) |
| `queue_long` | More than `runs` runs wait for their turn | |
| `request_due` | A person waits for an answer about their data. [Somebody may have asked in the middle of a letter](requests-of-people.md#what-stands-in-the-middle-of-a-letter) and nobody has looked at it yet: that is told at once. Or the day of a request that was noted is `days` away or less, at most 30, or over. It says the number and never a name. In an area with the part `organization_rules` | |
| `promise_due` | An agent [has promised something by a day](promises.md), such as "a colleague will call you on Friday", and nobody has it in hand, or a letter [wants something by a day](promises.md#what-a-letter-wants-by-a-day), and nothing was done for it. It is told `days` before, at most 14, and when the day is over, and once for each day, with how many there are and no word of them. In an area with the part `organization_rules` | |
| `danger_reported` | [A letter may say that somebody was hurt or can be, or that data is in the wrong hands](danger-in-a-letter.md), and nobody looks after it yet. Each letter is told at once, with what it may say and the day on which it came, and never with a word of it. In an area with the part `organization_rules` | |
| `came_back` | [A mail of an agent came back as undeliverable](came-back.md), such as because there is no such address, and nobody has seen to it yet. What comes back from one workflow on one day is told as one message, with the number and never with an address. In an area with the part `organization_rules` | |
| `ends_soon` | A certificate, a secret, a key, [a model that agents work with](models.md#when-a-model-ends) or an agent has its last day within `days`, at most 14. Of a [secret with a name of its own](named-secrets.md#before-the-day) and of [one of the settings file](change-secrets.md#a-day-for-a-secret-of-the-settings-file) you hear 30, 7 and 1 days before, whatever `days` says. [What ends by itself](change-secrets.md#what-ends-by-itself) has the list | |
| `action_unknown` | Nobody can say whether an action happened in a business system | |

`runs_failed`, `run_slow`, `cost`, `score`, `finding` and `rule_found` can ask about one package (`package`), or about one of its agents (`package` and `agent`). Test runs never count.

`score` and `finding` can ask about one kind of [real work](quality.md#whole-conversations-single-answers-and-calls-of-tools) with `work`: `run`, `answer`, `talk` for whole conversations, or `call` for calls of tools. Without it `score` asks about runs and answers, as it always did, and `finding` about every kind. Of calls, each tool has its own average, and the alert names the tool.

`forMinutes` says how long the cause has to last. For `connection_away`, `model_away`, `approval_waits`, `schedule_late` and `action_unknown` it is the question itself: "waits for longer than a day".

The Runtime asks every 15 seconds, and a connection once a minute. So somebody hears of it within two minutes, or two minutes after the time in `forMinutes`. It asks no model for an alert, because that costs money: what counts is what the calls of the runs find out. So one that was away for a single call and was never asked again tells nobody, and one that nobody has asked for two hours counts as over. A person who has [stopped](stops.md) the whole area knows that runs wait, so `queue_long` says nothing then.

### A judge finds something bad

Not every finding is worth a message at 3 o'clock at night, and one of them is. So `finding` tells in two ways:

- **What is critical is told at once**, one alert for each agent and judge, with the number of runs. It lasts until this judge has found nothing critical in this agent for 36 hours: judges look at the work of a day in the night after it, so two nights in a row are one alert. Somebody takes it like any other.
- **Everything else is told once a day**, in one message for the area, from 8 o'clock in its time zone. It says how many runs have a finding that is high, medium or low, and of which agents. A day without one is quiet.

With `from: critical` there is no daily message, and with `from: high` it has only what is high. The daily message comes once: nobody is reminded, and nobody hears that it is over. When the Runtime was off for some days, one message has what was found meanwhile, at most of seven days.

A message names the agent, the judge and the numbers, and never what the judge has written. Whoever may read that finds it behind the link. `forMinutes` has no meaning here and is refused.

This alert is of the Runtime, about what one judge said of one run. When [the look at the real work](improve.md#it-begins-by-itself) puts the same mistake of many runs together, it is a finding in Studio, and Studio tells [whoever looks after the agent](improve.md#messages), by email, as a notice or in a chat. You can have both: they go to other people.

### A rule finds something in a text

`rule_found` counts the runs and the texts that were not let in, in which a rule for texts has found something within `withinMinutes` (60 without it), and tells it when there are at least `atLeast` (1 without it). Each rule is an alert of its own. It is told once
within that time, and not again while the same rule goes on finding: the page [What the rules have found](checks-by-a-model.md#what-the-rules-have-found) has the number. The message names the rule, how bad it is and what followed. It never
has a word of the text. `forMinutes` has no meaning here and is refused.

## Who is told, and how

`tell` has up to five ways. All of them are told at once. A way with `onlyIfFailed: true` is only taken when the one before it does not work.

| Way | Whom it reaches |
| --- | --- |
| `{ by: email, roles: [operator] }` | Everybody with this role in the area, each in an email of their own. Also `people` with addresses (that of somebody who has [left](runtime.md#when-somebody-leaves) is left out), `owner: true` for whoever answers for the agent it is about, or for the role that looks after the secret it is about, and `group: true` for those who may decide about the approval that waits |
| `{ by: teams, name: Finance agents }` | A channel or a chat in Microsoft Teams. [How to get its address](#a-chat-in-teams-or-slack) |
| `{ by: slack, name: "#agents" }` | A channel in Slack |
| `{ by: webhook, address: https://on-call.example.com/agents }` | A program, with a [signed call](#for-the-program-that-is-called) |

**A message holds no text of a case**: no name of a customer, no number of an order, no reason of a run. It names the agent or the connection, the area and the numbers, and has a link to the page. Whoever opens it signs in as always.

**When something does not arrive**, it is sent again after 10 seconds, 30 seconds and a minute and a half. Then the next way with `onlyIfFailed` is taken. When no way of the alert works, the administrators of the area get an email. The page **Problems** of the area shows each way that does not work and why, until it works again.

A message can come twice, when a program is killed at the moment at which it sends. To a program that is called, both have the same `webhook-id`.

## When it lasts, and when it is over

- **Once for each cause.** The same cause opens an alert once, however often it is found, and however many programs run.
- **Again.** When nobody takes it, it is told again after `againMinutes`, which is 240. `null` tells it once.
- **A budget that is used up.** Whoever heard that a budget is at 80 % hears of it once more, at once, when nothing is left. The message says what the budget does now: what comes waits, goes one at a time or is refused, and until when. When somebody gives more and that is used up too, it is told again.
- **"I take it"** on its page: nobody hears of it again before the end, and everybody sees who looks after it. Whoever has it can give it back, and so can an operator or an administrator. When they [leave](runtime.md#when-somebody-leaves), it is given back by itself and told again at once, also when it is told only once.
- **Over.** When the cause is gone for five minutes, everybody who was told hears that it is over and how long it lasted. A cause that comes back within two hours has to be gone for half an hour the next time, so one that comes and goes is not told every few minutes.
- **Many at once.** When a network is down, a hundred connections are away. The first five are told one by one, and all others together in one message.
- **Quiet times.** With `quiet`, such as from 22:00 to 07:00 or on weekends, in the time zone of the area, nobody is told. What still lasts afterwards is told then. The end is not told in quiet times either, but after them.
- **Switched off or taken away** while it lasts: whoever was told hears that.


## The settings

Administrators set all of this up on the page **Alerts**. The [settings file](area-settings.md) can have alerts too, `alerts.<name>`, for the whole installation in one place. The secrets are given on the page in both cases, because no secret stands in a file.

```yaml
areas:
  finance:
    features: [alerts, budgets, quality, settings]
    alerts:
      runs-fail:
        when: { kind: runs_failed, percent: 5 }        # atLeast: 3, withinMinutes: 60
        tell:
          - { by: teams, name: Finance agents }
          - { by: webhook, address: https://on-call.example.com/agents }
      approval-waits:
        when: { kind: approval_waits }
        forMinutes: 1440
        tell: [{ by: email, group: true }]
        againMinutes: 1440
        quiet: { from: "18:00", to: "08:00", weekends: true }
```

A [budget](budgets.md#what-a-budget-says) can say itself who gets an email when it is used up (`tell`). That is an alert too, with the name `limit:<name of the budget>`: it stands in the list of what was told, somebody can take it, and its page leads to the limit. It is changed at the budget and not among the alerts, and does not count among the 100.

An area has at most 100 alerts. A change counts at the next look, within 15 seconds. When a budget, a connection, an agent or a package that an alert names is gone, the page says so, because the alert never comes then. The page [Problems](releases.md#when-an-agent-is-gone) says it too.

## A chat in Teams or Slack

The chat gives an address of its own. Whoever has it can write into the chat, so it is a secret: it is typed once, stored encrypted, and nobody can read it back.

- **Microsoft Teams:** in the channel, open **Workflows** and take the template **Send webhook alerts to a channel**. Copy the address that it shows at the end. The old addresses of connectors (`….webhook.office.com`) do not work any more since May 2026, and the page refuses them. ([Microsoft's page](https://learn.microsoft.com/microsoftteams/platform/webhooks-and-connectors/how-to/add-incoming-webhook))
- **Slack:** in your Slack app, switch on **Incoming Webhooks**, press **Add New Webhook**, choose the channel, and copy the address. It begins with `https://hooks.slack.com/services/`. ([Slack's page](https://docs.slack.dev/messaging/sending-messages-using-incoming-webhooks))

**Send a test** on the page sends one before anything is saved. The test of an email goes to whoever presses, and to nobody else.

## For the program that is called

A call is a `POST` with JSON, signed as [Standard Webhooks](https://www.standardwebhooks.com) says, as every other [call of the Runtime](programs.md). The page makes the secret and shows it once.

```json
{
  "type": "alert.open",
  "timestamp": "2026-12-28T13:10:12.000Z",
  "data": {
    "area": "finance", "alert": "runs-fail", "id": "01a2be7d-…", "about": {},
    "title": "12.5 % of the runs failed within an hour",
    "says": ["You hear of it again after 4 hours, unless somebody takes it."],
    "facts": { "Runs": "5 of 40", "Since": "28 Dec 2026, 14:09" },
    "text": "[Finance] 12.5 % of the runs failed within an hour",
    "link": "https://agents.example.com/areas/finance/alerts/01a2be7d-…"
  }
}
```

| `type` | Means |
| --- | --- |
| `alert.open` | It has begun |
| `alert.again` | Nobody has taken it, and it still lasts |
| `alert.over` | It is over. Close the incident with the same `data.id` |
| `alert.test` | Somebody pressed **Send a test** |

- `data.id` is the same in all calls about one alert. Use it as the key of the incident in your on-call service.
- Answer with 2xx within 20 seconds. 408, 425, 429 and 5xx are tried again, other 4xx are not. The Runtime follows no redirect.
- **Another secret** holds at once, and the one before it signs beside it for 24 hours. So there are two signatures in the header, and yours has to be one of them.
- An address in your own network is refused, unless whoever runs the installation allows its host under `network.insideHosts` ([which addresses these are](runtime.md#addresses-that-somebody-types)).

## Who may do what

| Who | Does |
| --- | --- |
| Administrators | Make, change, test and switch off alerts, and take one |
| Operators | See all alerts and what was told, and take one |
| Builders and auditors | See all alerts and what was told |
| Everybody else in the area | See what they were told themselves, and take it |

A key of a program with one of these roles reads the same, and changes nothing. Whoever is not in the area hears that it is not there. Who has changed an alert, given a secret, sent a test, taken an alert or given it back stands in the record of the area.

## For whoever runs the Runtime

- **No mail server.** Without the setting `mail` no alert reaches anybody by email, and the page asks for another way before it turns on the proposed ones.
- **More than one program.** Each of them asks, and the database lets one of them write down what it means. When one is killed, another one goes on within 15 seconds.
- **Where it is.** [The tables](database.md) `alert_times`, `alert_messages`, `alert_secrets`, `alert_rounds` and `alert_looks`. They are in each [backup](restore.md). The secrets are encrypted with the [keys of the installation](change-secrets.md).
- **Switched off again**, nobody is told, and what was there stays. Switched on again, it goes on.
- **In the log:** `alerts_failed` when a look did not work, for example because the database was away. The next one comes after 15 seconds. `alert_not_sent` when a way does not work.
- **When the Runtime itself is down, it tells nobody.** Watch `/health/ready` from outside ([runtime.md](runtime.md)), or use the [rule for a silent Runtime](telemetry.md#charts-and-alerts).
