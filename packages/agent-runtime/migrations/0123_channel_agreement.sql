-- 0123_channel_agreement: a chat program of another company, such as Telegram, gets no text before an administrator has said yes to that (CHN-4, #1992).
-- The settings cannot say it: the yes is a person's, and stands here with who gave it. It ends when the settings do not name the channel any more.
alter table channels
  add column agreed_by text references people (id),
  add column agreed_at timestamptz,
  add constraint channels_agreed_check check ((agreed_by is null) = (agreed_at is null));
