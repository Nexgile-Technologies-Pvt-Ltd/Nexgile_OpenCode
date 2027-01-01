# Running it

The queue calls the service with the name of an event (`parcel_lost`, `parcel_found`, `parcel_late`).

Which reports are sent is kept in the table `settings` (`daily`, `weekly`), and the office changes it there.

After a move of the store to another machine somebody starts `node --experimental-strip-types tools/count-again.ts` once.
