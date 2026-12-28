-- Performance only: who can see or change what stays the same.
-- Access rules called has_role()/auth.uid() etc. once per ROW. Wrapping them in
-- (SELECT …) makes Postgres evaluate them once per QUERY, and the family/shared
-- package checks compare against one list instead of a lookup per row.

CREATE OR REPLACE FUNCTION public.my_family_child_ids()
RETURNS uuid[] LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $f$ SELECT COALESCE(array_agg(child_user_id), '{}'::uuid[]) FROM public.family_links WHERE parent_user_id = auth.uid() $f$;

CREATE OR REPLACE FUNCTION public.my_family_linked_ids()
RETURNS uuid[] LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $f$ SELECT COALESCE(array_agg(CASE WHEN parent_user_id = auth.uid() THEN child_user_id ELSE parent_user_id END), '{}'::uuid[])
  FROM public.family_links WHERE parent_user_id = auth.uid() OR child_user_id = auth.uid() $f$;

CREATE OR REPLACE FUNCTION public.my_member_package_ids()
RETURNS uuid[] LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $f$ SELECT COALESCE(array_agg(package_id), '{}'::uuid[]) FROM public.package_members WHERE student_id = auth.uid() $f$;

DO $do$
DECLARE
  r record; q text; c text;
  tables text[] := ARRAY['lessons','class_packages','package_members','lesson_attendees','package_payments','profiles',
    'user_roles','videos','student_media','fixed_schedule_slots','recurring_lesson_slots','subscriptions','payments',
    'stripe_payments','golf_rounds','analysis_requests','student_coach_notes','student_highlights','student_points',
    'point_transactions','student_reports','notifications','pro_zone_media','family_links','staff_permissions'];
  e text; i int;
BEGIN
  FOR r IN SELECT tablename, policyname, qual, with_check FROM pg_policies
           WHERE schemaname = 'public' AND tablename = ANY (tables)
             AND COALESCE(qual,'') || COALESCE(with_check,'') !~* 'SELECT (auth\.uid|has_role|is_coach)\('
  LOOP
    q := r.qual; c := r.with_check;
    FOR i IN 1..2 LOOP
      e := CASE i WHEN 1 THEN q ELSE c END;
      CONTINUE WHEN e IS NULL;
      e := regexp_replace(e, 'is_family_parent_of\(auth\.uid\(\), ([a-z_.]+)\)', '(\1 = ANY ((SELECT public.my_family_child_ids())::uuid[]))', 'g');
      e := regexp_replace(e, 'is_family_linked\(auth\.uid\(\), ([a-z_.]+)\)', '(\1 = ANY ((SELECT public.my_family_linked_ids())::uuid[]))', 'g');
      e := regexp_replace(e, 'is_package_member\(([a-z_.]+), auth\.uid\(\)\)', '(\1 = ANY ((SELECT public.my_member_package_ids())::uuid[]))', 'g');
      e := regexp_replace(e, '\m(has_role|is_coach|has_staff_permission|staff_access_coach|has_pro_zone_access)\(auth\.uid\(\)((, ''[^'']*''::[a-z_]+)?)\)', '(SELECT public.\1(@UID@\2))', 'g');
      e := replace(e, 'auth.uid()', '(SELECT auth.uid())');
      e := replace(e, '@UID@', 'auth.uid()');
      IF i = 1 THEN q := e; ELSE c := e; END IF;
    END LOOP;
    IF q IS DISTINCT FROM r.qual OR c IS DISTINCT FROM r.with_check THEN
      EXECUTE format('ALTER POLICY %I ON public.%I', r.policyname, r.tablename)
        || CASE WHEN q IS NOT NULL THEN ' USING (' || q || ')' ELSE '' END
        || CASE WHEN c IS NOT NULL THEN ' WITH CHECK (' || c || ')' ELSE '' END;
    END IF;
  END LOOP;
END $do$;

CREATE INDEX IF NOT EXISTS idx_class_packages_user_id ON public.class_packages (user_id);
CREATE INDEX IF NOT EXISTS idx_class_packages_coach_id ON public.class_packages (coach_id);

-- The student's video page already listens for these; the tables were never published.
ALTER PUBLICATION supabase_realtime ADD TABLE public.videos, public.student_media;
