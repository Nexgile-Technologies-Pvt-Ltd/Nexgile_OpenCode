# Design Document

## Keeping a basket

A job deletes each night the baskets that nobody opened for 90 days ([keep.ts](/src/baskets/keep.ts)).

## Size of a basket

A basket holds at most 100 different items ([limits.ts](/src/baskets/limits.ts)).

## Adding an item

An item that is sold out is refused with `409 sold_out` ([add.ts](/src/baskets/add.ts)).
