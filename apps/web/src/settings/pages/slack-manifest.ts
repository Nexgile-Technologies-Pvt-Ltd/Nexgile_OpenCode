/**
 * The text a Slack app is made from (SRC-13, #916): what a customer's IT pastes under "From a manifest". It holds the
 * rights of `KNOWLEDGE_CONNECTION_RIGHTS`, the message shortcut **Save to Specs**, and the address where Slack sends it.
 * `docs/specs/connect-slack.md` shows the same text (`__tests__/slack-manifest.test.ts` compares the two).
 */
import { KNOWLEDGE_CONNECTION_RIGHTS, KNOWLEDGE_READER_RIGHTS, SLACK_SHORTCUT, SLACK_WEBHOOK_PATH } from '@nexgile/platform-client'

/** What the app and its shortcut are called in Slack. Its workspace shows them to everybody, so they stay in one language. */
export const SLACK_APP_NAME = 'Nexgile Specs'
export const SLACK_SHORTCUT_NAME = 'Save to Specs'

/** `origin`: the address of this Nexgile, which Slack must be able to call over HTTPS. */
export const slackManifest = (origin: string): string =>
  JSON.stringify(
    {
      display_information: { name: SLACK_APP_NAME, description: 'Saves a thread as a file in a Specs project, when somebody asks for it.' },
      features: {
        bot_user: { display_name: SLACK_APP_NAME, always_online: false },
        shortcuts: [{ name: SLACK_SHORTCUT_NAME, type: 'message', callback_id: SLACK_SHORTCUT, description: 'Save this thread in a Specs project' }],
      },
      oauth_config: { scopes: { bot: [...KNOWLEDGE_CONNECTION_RIGHTS.slack, ...KNOWLEDGE_READER_RIGHTS.slack] } },
      settings: { interactivity: { is_enabled: true, request_url: `${origin}${SLACK_WEBHOOK_PATH}` }, org_deploy_enabled: false, socket_mode_enabled: false, token_rotation_enabled: false },
    },
    null,
    2,
  )
