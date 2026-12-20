create unique index if not exists analysis_requests_stripe_session_id_key on public.analysis_requests (stripe_session_id) where stripe_session_id is not null;
