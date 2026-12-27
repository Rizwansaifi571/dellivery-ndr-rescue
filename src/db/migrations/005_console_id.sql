-- The conversation id is the customer's key to the chat, so the console must not show it to visitors. It uses this id instead.
alter table conversations add column console_id uuid not null default gen_random_uuid() unique;
