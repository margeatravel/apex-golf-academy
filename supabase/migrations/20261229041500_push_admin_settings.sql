-- Coach settings: who has turned on phone notifications, and a test to oneself.
create or replace function public.push_admin_status()
returns jsonb language plpgsql stable security definer set search_path to 'public' as $f$
begin
  if auth.uid() is null or not public.has_role(auth.uid(), 'admin'::app_role) then
    raise exception 'Admin only' using errcode = '42501';
  end if;
  return (
    with students as (
      select p.id, coalesce(nullif(trim(p.full_name), ''), p.email) as name
        from public.profiles p join auth.users u on u.id = p.id
       where u.last_sign_in_at is not null and coalesce(p.is_archived, false) = false
         and exists (select 1 from public.user_roles r where r.user_id = p.id and r.role::text = 'student')
         and not exists (select 1 from public.user_roles r where r.user_id = p.id and r.role::text <> 'student')
    ), active as (
      -- Subscriptions older than the current signing key cannot receive anything.
      select distinct s.user_id from public.push_subscriptions s
       where s.created_at >= (select k.created_at from public.push_vapid_keys k)
    )
    select jsonb_build_object(
      'total', (select count(*) from students),
      'active', coalesce((select jsonb_agg(st.name order by st.name) from students st join active a on a.user_id = st.id), '[]'::jsonb))
  );
end $f$;

create or replace function public.push_test_to_me()
returns boolean language plpgsql security definer set search_path to 'public' as $f$
begin
  if auth.uid() is null or not public.has_role(auth.uid(), 'admin'::app_role) then
    raise exception 'Admin only' using errcode = '42501';
  end if;
  if not exists (select 1 from public.push_subscriptions s where s.user_id = auth.uid()
                  and s.created_at >= (select k.created_at from public.push_vapid_keys k)) then
    return false;
  end if;
  perform public.push_to_student(auth.uid(), 'Tienes un video nuevo', 'Prueba: así les llega a tus alumnos.', '/admin/settings', 'test-' || gen_random_uuid());
  return true;
end $f$;

revoke all on function public.push_admin_status(), public.push_test_to_me() from public, anon;
grant execute on function public.push_admin_status(), public.push_test_to_me() to authenticated;
