-- Verifies a password for the delete-account Edge Function without calling
-- Supabase Auth's CAPTCHA-protected password sign-in endpoint.
-- The caller's JWT is already verified and rate-limited (5/hr) before this runs.
create function public.verify_account_deletion_password(p_email text, p_password text)
returns uuid language plpgsql security definer set search_path = ''
as $$
declare
  matched_id uuid;
begin
  if p_email is null or length(p_email) = 0 or p_password is null or length(p_password) = 0 then
    return null;
  end if;
  select id into matched_id
    from auth.users
    where lower(email) = lower(p_email)
      and encrypted_password is not null
      and length(encrypted_password) > 0
      and extensions.crypt(p_password, encrypted_password) = encrypted_password
    limit 1;
  return matched_id;
end;
$$;

revoke execute on function public.verify_account_deletion_password(text, text)
  from public, anon, authenticated;
grant execute on function public.verify_account_deletion_password(text, text) to service_role;
