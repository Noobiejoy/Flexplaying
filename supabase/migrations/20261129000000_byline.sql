-- Byline: the name (and optional bio) shown as the author of published articles.
-- EditorialOS applies it to the WordPress account it publishes through, so every
-- article from that account, old and new, shows this name.
alter table public.workspace_settings
  add column if not exists byline_name text check (byline_name is null or char_length(byline_name) between 2 and 80),
  add column if not exists byline_bio text not null default '' check (char_length(byline_bio) <= 600);
