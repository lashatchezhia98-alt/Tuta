-- A retired topic keeps its key and labels on historical posts.
create table public.community_topics (
  id text primary key check (id ~ '^[a-z][a-z0-9_-]{0,62}$'),
  label_ka text not null check (char_length(btrim(label_ka)) between 1 and 60),
  label_en text not null check (char_length(btrim(label_en)) between 1 and 60),
  active boolean not null default true,
  created_at timestamptz not null default now()
);

alter table public.community_topics enable row level security;
revoke all on public.community_topics from public, anon, authenticated;
grant select on public.community_topics to authenticated;
grant select, insert, update (label_ka, label_en, active) on public.community_topics to service_role;
create policy "members can read community topic labels" on public.community_topics
  for select to authenticated using (true);

insert into public.community_topics (id, label_ka, label_en, created_at) values
  ('cycle', 'ციკლი', 'Cycle', '2000-01-01 00:00:01+00'),
  ('symptoms', 'სიმპტომები', 'Symptoms', '2000-01-01 00:00:02+00'),
  ('wellbeing', 'კეთილდღეობა', 'Wellbeing', '2000-01-01 00:00:03+00'),
  ('nutrition', 'კვება', 'Nutrition', '2000-01-01 00:00:04+00'),
  ('pregnancy', 'ორსულობა', 'Pregnancy', '2000-01-01 00:00:05+00'),
  ('questions', 'კითხვები', 'Questions', '2000-01-01 00:00:06+00');

-- Replace the static list without rewriting any existing posts. The existing
-- community_posts_topic_idx starts with topic and also covers the foreign key.
alter table public.community_posts
  drop constraint if exists community_posts_topic_check,
  add constraint community_posts_topic_fkey foreign key (topic) references public.community_topics(id) on delete restrict;

create function public.require_active_community_topic() returns trigger
language plpgsql security invoker set search_path = '' as $$
begin
  if tg_op = 'UPDATE' then
    if new.topic is not distinct from old.topic then return new; end if;
  end if;
  if not exists (select 1 from public.community_topics where id = new.topic and active) then
    raise exception 'Community topic is unavailable' using errcode = '23514';
  end if;
  return new;
end;
$$;
revoke all on function public.require_active_community_topic() from public, anon;

create trigger community_posts_require_active_topic
before insert or update of topic on public.community_posts
for each row execute function public.require_active_community_topic();
