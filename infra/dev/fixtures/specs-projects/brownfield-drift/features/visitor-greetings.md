# Greetings for visitors

A visitor gets a greeting with their name, in the words of the greeting library.

## How often

A visitor can ask for up to 60 greetings a minute. After that, they are asked to wait a minute before they ask again
([limits](/src/rate-limit.ts)).

## Names

A visitor who gives no name is greeted as "friend" ([greeting](/src/greet.ts)).
