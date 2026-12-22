# Incident response

## Severity levels

SEV-1 means that customers cannot work or that data was lost. SEV-2 means that an important function fails for some of them. SEV-3 is everything that can wait until the next working day.

## Who is woken up

For SEV-1 the engineer on call is paged at any hour and must answer within 5 minutes. After 10 minutes without an answer the page goes to the second engineer, after 20 minutes to the head of engineering.

## Roles during an outage

One person leads and does not type commands. One person writes the timeline. One person speaks with support and the status page. Everybody else stays out of the channel.

## Telling customers

The first notice appears on the status page within 15 minutes of the start. New notices follow every 30 minutes, even when nothing has changed.

## Going back to the previous version

If the last deployment is younger than two hours, roll it back first and look for the cause afterwards. A database change is never undone by hand.

## Learning from it

A review without blame takes place within five working days. It names what helped, what was missing and at most three actions, each with an owner and a date.
