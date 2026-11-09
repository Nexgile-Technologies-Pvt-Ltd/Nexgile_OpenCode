# Messaging

Messaging connects a session to a chat platform so you can reach the agent from your phone. Supported platforms are **Telegram**, **WhatsApp** and **Lark / Feishu**.

## Setting up

1. Open **Settings > Messaging**.
2. Pick a platform and follow its connection steps (a bot token for Telegram or Lark, a QR code pairing for WhatsApp).
3. Pair a chat with a workspace or a session. Paired chats appear under **Active Bindings**, where you can open or remove them.

## How it works

- Messages from a paired chat are sent to the bound session; the agent's replies come back to the chat.
- A Telegram supergroup with topics can be paired with a workspace, and automations can post to a specific topic.
- Only chats you paired can talk to the agent. Remove a binding to cut access immediately.
- The connection runs inside the desktop app, so the app must be open for messages to be answered.
