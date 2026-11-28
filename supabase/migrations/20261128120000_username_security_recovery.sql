-- Username + security-question recovery and server-side rate limiting.
-- Stored in private schema so clients can never read hashes or enumerate usernames directly.
create table private.account_recovery (
  user_id uuid primary key references auth.users(id) on delete cascade,
  username text not null unique,
  question_id text not null check (question_id in (
    'first_pet',
    'birth_city',
    'childhood_nickname',
    'first_school',
    'favorite_teacher',
    'first_car'
  )),
  answer_hash text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table private.account_recovery enable row level security;
revoke all on private.account_recovery from public, anon, authenticated;

create table private.password_reset_attempts (
  rate_key text not null,
  attempted_at timestamptz not null default now()
);
create index password_reset_attempts_key_time
  on private.password_reset_attempts (rate_key, attempted_at);
alter table private.password_reset_attempts enable row level security;
revoke all on private.password_reset_attempts from public, anon, authenticated;

create function public.set_account_recovery(
  p_user_id uuid,
  p_username text,
  p_question_id text,
  p_answer_hash text
)
returns void language plpgsql security definer set search_path = ''
as $$
begin
  insert into private.account_recovery (user_id, username, question_id, answer_hash)
    values (p_user_id, p_username, p_question_id, p_answer_hash)
    on conflict (user_id) do update set
      username = excluded.username,
      question_id = excluded.question_id,
      answer_hash = excluded.answer_hash,
      updated_at = now();
end;
$$;
revoke execute on function public.set_account_recovery(uuid, text, text, text)
  from public, anon, authenticated;
grant execute on function public.set_account_recovery(uuid, text, text, text) to service_role;

create function public.get_account_recovery(p_username text)
returns table (user_id uuid, question_id text, answer_hash text)
language sql security definer set search_path = ''
as $$
  select r.user_id, r.question_id, r.answer_hash
    from private.account_recovery r
    where r.username = p_username
    limit 1;
$$;
revoke execute on function public.get_account_recovery(text)
  from public, anon, authenticated;
grant execute on function public.get_account_recovery(text) to service_role;

-- Records one attempt under p_key and returns false once p_limit attempts exist in p_window_seconds.
create function public.record_password_reset_attempt(
  p_key text,
  p_limit integer,
  p_window_seconds integer
)
returns boolean language plpgsql security definer set search_path = ''
as $$
declare
  recent integer;
begin
  perform pg_advisory_xact_lock(hashtextextended(p_key, 17));
  delete from private.password_reset_attempts
    where rate_key = p_key
      and attempted_at < now() - make_interval(secs => p_window_seconds);
  select count(*) into recent
    from private.password_reset_attempts where rate_key = p_key;
  if recent >= p_limit then
    return false;
  end if;
  insert into private.password_reset_attempts (rate_key) values (p_key);
  return true;
end;
$$;
revoke execute on function public.record_password_reset_attempt(text, integer, integer)
  from public, anon, authenticated;
grant execute on function public.record_password_reset_attempt(text, integer, integer) to service_role;
