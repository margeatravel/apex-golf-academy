-- lesson_attendees was created by raw SQL (20261127140000) with an RLS
-- policy but no table grants, so authenticated reads can fail with
-- "permission denied for table lesson_attendees" and blank the calendar.
grant select on public.lesson_attendees to authenticated;
grant select, insert, update, delete on public.lesson_attendees to service_role;
