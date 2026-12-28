-- Merge two profiles of the same student, all or nothing.
-- * Decides which profile survives: the one the student can sign in with.
-- * Moves every student-owned record, including the points history.
-- Called by the merge-students edge function with the admin's own session.
create or replace function public.merge_student_records(p_primary uuid, p_duplicate uuid)
returns jsonb
language plpgsql
security definer
set search_path to 'public'
as $fn$
declare
  c_fake constant text := '(placeholder|@archived\.local$)';
  k uuid := p_primary;   -- kept
  d uuid := p_duplicate; -- absorbed
  kp public.profiles%rowtype;
  dp public.profiles%rowtype;
  k_email text; d_email text; k_seen timestamptz; d_seen timestamptz;
  k_fake boolean; d_fake boolean;
  v_swapped boolean := false;
  v_moved jsonb := '{}'::jsonb;
  v_n integer; v_done integer;
  r record; s record; v_ctid tid;
begin
  if auth.uid() is null or not public.has_role(auth.uid(), 'admin'::app_role) then
    raise exception 'Admin only' using errcode = '42501';
  end if;
  if k is null or d is null or k = d then
    raise exception 'Invalid primaryId / duplicateId';
  end if;

  perform 1 from public.profiles where id in (k, d) order by id for update;
  select * into kp from public.profiles where id = k;
  if not found then raise exception 'Profile not found'; end if;
  select * into dp from public.profiles where id = d;
  if not found then raise exception 'Profile not found'; end if;

  if exists (select 1 from public.user_roles where user_id in (k, d) and role::text <> 'student') then
    raise exception 'Coach, staff and admin accounts cannot be merged';
  end if;

  select email, last_sign_in_at into k_email, k_seen from auth.users where id = k;
  select email, last_sign_in_at into d_email, d_seen from auth.users where id = d;
  k_fake := coalesce(k_email, '') = '' or k_email ~* c_fake;
  d_fake := coalesce(d_email, '') = '' or d_email ~* c_fake;

  -- The surviving profile must be the one with the student's real login.
  if (k_fake and not d_fake)
     or (k_fake = d_fake and k_seen is null and d_seen is not null) then
    k := p_duplicate; d := p_primary; v_swapped := true;
    select * into kp from public.profiles where id = k;
    select * into dp from public.profiles where id = d;
  end if;

  -- Same class registered on both profiles: keep a single copy.
  delete from public.lessons l
   where l.student_id = d
     and exists (select 1 from public.lessons o
                  where o.student_id = k and o.lesson_date = l.lesson_date
                    and o.lesson_time is not distinct from l.lesson_time
                    and o.status is not distinct from l.status);
  get diagnostics v_n = row_count;
  if v_n > 0 then v_moved := v_moved || jsonb_build_object('lessons_duplicated_removed', v_n); end if;

  -- Fixed schedules. Same weekday and time on both: keep one active.
  update public.recurring_lesson_slots x set is_active = false
   where x.student_id = d and x.is_active
     and exists (select 1 from public.recurring_lesson_slots o
                  where o.student_id = k and o.is_active
                    and o.weekday = x.weekday and o.start_time = x.start_time);
  v_done := 0;
  for s in select id, after_package, after_package_id, after_package_resume_on
             from public.recurring_lesson_slots where student_id = d loop
    -- Changing the student clears the "after the package" plan; put it back.
    update public.recurring_lesson_slots set student_id = k where id = s.id;
    if s.after_package is not null or s.after_package_id is not null or s.after_package_resume_on is not null then
      update public.recurring_lesson_slots
         set after_package = s.after_package, after_package_id = s.after_package_id,
             after_package_resume_on = s.after_package_resume_on
       where id = s.id;
    end if;
    v_done := v_done + 1;
  end loop;
  if v_done > 0 then v_moved := v_moved || jsonb_build_object('recurring_lesson_slots', v_done); end if;
  update public.recurring_lesson_slots
     set attendee_ids = (select array_agg(distinct case when a = d then k else a end) from unnest(attendee_ids) a)
   where d = any(attendee_ids);

  -- Family links between the two profiles would point to themselves.
  delete from public.family_links
   where (parent_user_id = k and child_user_id = d) or (parent_user_id = d and child_user_id = k);
  delete from public.family_link_requests
   where (from_user_id = k and to_user_id = d) or (from_user_id = d and to_user_id = k);

  -- Everything else. drop_ok: one row per student, so when the kept profile
  -- already has it the repeated row is dropped. Any other clash cancels all.
  for r in
    select * from (values
      ('class_packages','user_id',false), ('lessons','student_id',false),
      ('package_members','student_id',true), ('lesson_attendees','student_id',true),
      ('lesson_confirmations','student_id',true), ('weekly_confirmation_tokens','student_id',true),
      ('fixed_schedule_slots','student_id',false), ('recurring_slot_change_requests','student_id',true),
      ('recurring_slot_package_link_log','student_id',false), ('priority_spot_requests','student_id',false),
      ('payments','student_id',false), ('stripe_payments','student_id',false),
      ('subscriptions','student_id',false), ('subscription_history','user_id',false),
      ('trial_change_log','student_id',false),
      ('videos','student_id',false), ('videos','uploaded_by',false),
      ('student_media','student_id',false), ('student_drills','student_id',false),
      ('student_highlights','student_id',false), ('student_coach_notes','student_id',false),
      ('student_reports','student_id',false), ('student_reports','created_by',false),
      ('analysis_requests','student_id',false), ('swing_analyses','user_id',false),
      ('ai_coach_sessions','student_id',false), ('ai_training_plans','student_id',false),
      ('ai_routing_log','student_id',false), ('coach_ai_conversations','student_context_id',false),
      ('golf_courses','student_id',false), ('student_courses','student_id',true),
      ('golf_rounds','student_id',false), ('handicap_history','user_id',false),
      ('tournament_entries','student_id',false),
      ('point_transactions','user_id',false), ('point_redemptions','user_id',false),
      ('notifications','user_id',false), ('broadcast_notification_reads','user_id',true),
      ('push_subscriptions','user_id',false), ('pro_zone_tip_progress','user_id',true),
      ('app_user_connections','user_id',true), ('parent_access_grants','student_id',false),
      ('family_links','parent_user_id',true), ('family_links','child_user_id',true),
      ('family_link_requests','from_user_id',true), ('family_link_requests','to_user_id',true),
      ('student_invites','inviter_id',false), ('student_invites','accepted_by',false),
      ('invite_redemptions','accepted_by',true),
      ('profiles','referred_by',false), ('profiles','managed_by',false)
    ) as t(tbl, col, drop_ok)
  loop
    v_done := 0;
    if r.drop_ok then
      for v_ctid in execute format('select ctid from public.%I where %I = $1', r.tbl, r.col) using d loop
        begin
          execute format('update public.%I set %I = $1 where ctid = $2', r.tbl, r.col) using k, v_ctid;
          v_done := v_done + 1;
        exception when unique_violation then
          execute format('delete from public.%I where ctid = $1', r.tbl) using v_ctid;
        end;
      end loop;
    else
      execute format('update public.%I set %I = $1 where %I = $2', r.tbl, r.col, r.col) using k, d;
      get diagnostics v_done = row_count;
    end if;
    if v_done > 0 then
      v_moved := v_moved || jsonb_build_object(r.tbl, coalesce((v_moved ->> r.tbl)::int, 0) + v_done);
    end if;
  end loop;

  -- Points balance: add both.
  if exists (select 1 from public.student_points where user_id = d) then
    if exists (select 1 from public.student_points where user_id = k) then
      update public.student_points a
         set total_points = a.total_points + b.total_points,
             lifetime_points = a.lifetime_points + b.lifetime_points,
             total_lessons_ever = a.total_lessons_ever + b.total_lessons_ever,
             reward_available = (a.total_points + b.total_points) >= 100,
             updated_at = now()
        from public.student_points b
       where a.user_id = k and b.user_id = d;
      delete from public.student_points where user_id = d;
    else
      update public.student_points set user_id = k where user_id = d;
    end if;
    v_moved := v_moved || jsonb_build_object('student_points', 1);
  end if;

  -- Profile details: only fill what the kept profile does not have.
  perform set_config('whs.auto_recalc', 'on', true); -- no extra handicap history row
  select * into kp from public.profiles where id = k;
  select * into dp from public.profiles where id = d;
  if dp.stripe_subscription_id is not null and kp.stripe_subscription_id is null then
    update public.profiles set stripe_customer_id = null, stripe_subscription_id = null where id = d;
    update public.profiles
       set stripe_customer_id = dp.stripe_customer_id, stripe_subscription_id = dp.stripe_subscription_id,
           subscription_status = dp.subscription_status, plan_tier = dp.plan_tier,
           current_period_end = dp.current_period_end
     where id = k;
  end if;
  if dp.manual_plan_override is not null and kp.manual_plan_override is null then
    update public.profiles
       set manual_plan_override = dp.manual_plan_override, override_expires_at = dp.override_expires_at,
           override_set_by = dp.override_set_by, override_set_at = dp.override_set_at
     where id = k;
  end if;
  update public.profiles
     set full_name = coalesce(nullif(btrim(full_name), ''), dp.full_name),
         phone = coalesce(nullif(phone, ''), dp.phone),
         photo_url = coalesce(nullif(photo_url, ''), dp.photo_url),
         handicap = coalesce(handicap, dp.handicap),
         handicap_goal = coalesce(handicap_goal, dp.handicap_goal),
         handicap_goal_date = coalesce(handicap_goal_date, dp.handicap_goal_date),
         goals = coalesce(goals, dp.goals),
         ghin_number = coalesce(ghin_number, dp.ghin_number),
         thegrint_username = coalesce(thegrint_username, dp.thegrint_username),
         birth_date = coalesce(birth_date, dp.birth_date),
         gender = coalesce(gender, dp.gender),
         ai_memory = coalesce(ai_memory, dp.ai_memory),
         assigned_coach_id = coalesce(assigned_coach_id, dp.assigned_coach_id),
         is_archived = false, archived_at = null
   where id = k;
  perform set_config('whs.auto_recalc', 'off', true);

  -- The kept profile stays a student; the absorbed one stops being one.
  insert into public.user_roles (user_id, role) values (k, 'student') on conflict (user_id, role) do nothing;
  delete from public.user_roles where user_id = d;
  update public.profiles set is_archived = true, archived_at = now() where id = d;

  return jsonb_build_object('keptId', k, 'absorbedId', d, 'swapped', v_swapped, 'moved', v_moved);
end;
$fn$;

revoke all on function public.merge_student_records(uuid, uuid) from public, anon;
grant execute on function public.merge_student_records(uuid, uuid) to authenticated;
