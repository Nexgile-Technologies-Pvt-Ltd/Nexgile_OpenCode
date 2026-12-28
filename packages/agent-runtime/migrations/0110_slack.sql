-- 0110_slack: agents in Slack (CHN-3, #1991).

-- Its secrets are called as in the settings file: botToken, signingSecret, appToken
alter table channel_secrets drop constraint channel_secrets_name_check;
alter table channel_secrets add constraint channel_secrets_name_check check (name ~ '^[a-z][a-zA-Z_]{0,30}$');
