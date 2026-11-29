-- This project doesn't auto-grant table privileges to API roles.
grant select, insert, update, delete on public.lesson_share_links to service_role;
grant select, insert, update on public.lesson_share_links to authenticated;
