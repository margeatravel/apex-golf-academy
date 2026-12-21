-- Keep profiles.email in step when a user confirms their own email change.
-- email_change is only set by the self-service flow, so admin/merge updates of
-- auth.users.email are not affected.
CREATE OR REPLACE FUNCTION public.sync_profile_email_on_change()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
BEGIN
  IF coalesce(OLD.email_change, '') <> '' AND lower(NEW.email) = lower(OLD.email_change) THEN
    UPDATE public.profiles SET email = NEW.email WHERE id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS on_auth_user_email_changed ON auth.users;
CREATE TRIGGER on_auth_user_email_changed
  AFTER UPDATE OF email ON auth.users
  FOR EACH ROW WHEN (OLD.email IS DISTINCT FROM NEW.email)
  EXECUTE FUNCTION public.sync_profile_email_on_change();
