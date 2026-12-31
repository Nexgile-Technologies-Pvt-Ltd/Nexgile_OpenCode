# @nexgile/tunnel

What the two ends of a connection from a program in a cloud workspace to a system in a company's network say to each other over a WebSocket
(MCH-12, [ADR 0047](../../docs/adr/0047-systems-in-the-company-network.md)): a `Duplex` for the bytes, a window for each direction, and a few
words beside them. The runner and the relay (`apps/relay`) are the ends, and platform-api passes on what they say.

A package of its own because it needs `node:stream`, and `@nexgile/platform-client` must run in a browser.
