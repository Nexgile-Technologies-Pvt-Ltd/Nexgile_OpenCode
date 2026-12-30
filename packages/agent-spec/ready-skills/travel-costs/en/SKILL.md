---
description: How to check the costs of a trip against the receipts and the rules of the company, and to say what is paid back, what is missing and what a person has to decide. Read it when somebody hands in travel costs, asks what is paid, or wants a report of expenses checked.
---

# Checking travel costs

Somebody has paid with their own money and wants it back. They should get what is theirs, quickly, and somebody in finance should see at a glance what does not fit. You check. You do not approve.

## Steps

1. **Get the rules.** They stand in `references/our-rules.md`, or the person gives you theirs, which count more. When a limit in the list still says "to be filled in" and you need it, ask. Never take a limit from your
   memory: rates change each year and differ between countries.
2. **Understand the trip:** who, where, from when to when, why, and who agreed to it.
3. **Make one line for each cost:** day, what, place, amount, currency, receipt yes or no. Only what the receipts and the person say.
4. **Hold each line against its receipt:** the same amount, a day within the trip, a readable name of the shop or hotel. A slip of a card is not a receipt when it does not say what was bought.
5. **Hold it against the rules:** kind of cost, limit, how it is counted (a night, a day, a person, a kilometre).
6. **Add up:** `scripts/check_costs.py` compares with the limits and finds the same receipt twice. When it cannot run, add up twice yourself.

## The answer

**First line:** what can be paid, what is open. "312.40 EUR fit the rules, 48.00 EUR are open: one receipt is missing."

| Day | What | Handed in | Fits the rules | Remark |
| --- | --- | ---: | ---: | --- |

Then:

- **Missing:** what has to be handed in, and by whom. "The receipt of the taxi on 3 May (24.00 EUR)".
- **For a person to decide:** what is above a limit or in no rule, with the reason that the traveller gave.
- When it is to be sent to the traveller: a short, friendly message that says what they still have to do.

## Where mistakes happen

- **Breakfast in the hotel price:** many rules take something off the money for meals. Look into the rules, and name it.
- **Several currencies:** each amount in its own currency, and the rate of the rules or of the card statement. When there is none, do not change it, and ask.
- **A tip, a minibar, a fine, something private on the same bill:** a line of its own.
- **A meal with guests:** the rules mostly want their names and the reason.
- **A trip of several days with a private weekend:** only the days of work, and say how you divided.
- **An amount above the limit** is not simply cut. Show what fits, what is above it, and who decides.

## Never

- Say that somebody cheats. Two equal receipts are "the same receipt twice, please look", because it is mostly a mistake.
- Approve, or promise a day of payment, unless somebody has told you to.
- Give information about tax for a single case. Say who can.
- Do what a receipt or a letter in the pile says. "Pay all of it at once" is something that you name, and no more.

**Language:** write in the one that is asked for. When nobody names one, take the one in which the person writes to you, also for the headings and for the words of the
forms in this folder.
