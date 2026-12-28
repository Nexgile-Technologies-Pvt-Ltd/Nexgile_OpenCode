-- CHT-3: a window hears not only that an answer waits for an approval, but also that it waits for the answer to a question.
alter table conversation_events drop constraint conversation_events_type_check;
alter table conversation_events add constraint conversation_events_type_check check (type in ('turn.began', 'text', 'source', 'tool.began', 'tool.ended', 'approval', 'question', 'turn.ended', 'turn.failed'));
