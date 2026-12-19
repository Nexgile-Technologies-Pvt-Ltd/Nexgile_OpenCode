# Architecture standards

The rules every design of this project follows. A design that must break one says why in its own section and asks the
architecture group first.

1. A service reads and writes only its own database; it reaches another service's data through that service's API.
2. Every call from one service to another sets a timeout of at most 2 seconds.
3. Personal data (names, phone numbers, addresses) is stored only in the EU region.
