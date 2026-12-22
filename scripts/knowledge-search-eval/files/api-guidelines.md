# API guidelines

## Names of resources

Paths hold plural nouns in lower case with hyphens, such as /purchase-orders. Verbs do not appear in a path.

## Lists in portions

A list answers at most 100 entries with a cursor for the next ones. Page numbers are not used, because entries move while somebody reads.

## Sending the same request twice

A request that creates something carries the header Idempotency-Key. The service keeps the key for 24 hours and gives the first answer again instead of creating a second object.

## Too many calls

A client may make 600 calls a minute. Above that the answer is 429 with the header Retry-After, which says how many seconds to wait.

## Breaking changes

A field is never removed or renamed within a version. The old version stays available for 12 months after the new one was announced, and its answers carry the header Sunset.

## Dates and amounts

Times are written in UTC as in ISO 8601. Money is a whole number of the smallest unit with the currency beside it, never a decimal fraction.

## Webhooks

Each event is signed with HMAC-SHA-256 over the raw body. A receiver that does not answer with 2xx within 10 seconds gets the event again, up to eight times over two days.
