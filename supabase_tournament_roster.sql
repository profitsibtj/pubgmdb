BEGIN;

ALTER TABLE public.roster ADD COLUMN IF NOT EXISTS player_identity text;

CREATE OR REPLACE FUNCTION public.guard_tournament_name_update()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  IF OLD.data->>'name' IS DISTINCT FROM NEW.data->>'name'
     AND current_setting('pubgmdb.rename_tournament_id', true) IS DISTINCT FROM NEW.id THEN
    RAISE EXCEPTION 'Use Rename Tournament to keep its records linked.';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS guard_tournament_name_update ON public.tournaments;
CREATE TRIGGER guard_tournament_name_update
BEFORE UPDATE OF data ON public.tournaments
FOR EACH ROW EXECUTE FUNCTION public.guard_tournament_name_update();

CREATE OR REPLACE FUNCTION public.rename_tournament(
  tournament_id text,
  previous_name text,
  next_name text
)
RETURNS void
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  saved_name text;
  old_key text;
  new_key text;
BEGIN
  next_name := btrim(next_name);
  IF coalesce(next_name, '') = '' OR coalesce(btrim(previous_name), '') = '' THEN
    RAISE EXCEPTION 'Enter a tournament name.';
  END IF;

  PERFORM pg_advisory_xact_lock(187454, 1);
  SELECT data->>'name' INTO saved_name
    FROM public.tournaments
    WHERE id = tournament_id
    FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Tournament not found. Refresh the page and try again.';
  END IF;
  IF saved_name = next_name THEN
    RETURN;
  END IF;
  IF saved_name IS DISTINCT FROM previous_name THEN
    RAISE EXCEPTION 'The tournament name changed. Refresh the page and try again.';
  END IF;

  old_key := lower(btrim(saved_name));
  new_key := lower(next_name);
  IF EXISTS (SELECT 1 FROM public.tournaments WHERE id <> tournament_id AND lower(btrim(data->>'name')) IN (old_key, new_key))
     OR (old_key <> new_key AND (
       EXISTS (SELECT 1 FROM public.matches WHERE lower(btrim(league)) = new_key)
       OR EXISTS (SELECT 1 FROM public.schedules WHERE lower(btrim(league)) = new_key)
       OR EXISTS (SELECT 1 FROM public.daily_stats WHERE lower(btrim(league)) = new_key)
       OR EXISTS (SELECT 1 FROM public.roster WHERE lower(btrim(league)) = new_key)
     )) THEN
    RAISE EXCEPTION 'A tournament or its records already use one of these names.';
  END IF;

  PERFORM set_config('pubgmdb.rename_tournament_id', tournament_id, true);
  UPDATE public.tournaments
  SET data = jsonb_set(data, '{name}', to_jsonb(next_name)), updated_at = now()
  WHERE id = tournament_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'You do not have permission to rename this tournament.' USING ERRCODE = '42501';
  END IF;
  UPDATE public.matches SET league = next_name WHERE lower(btrim(league)) = old_key;
  UPDATE public.schedules SET league = next_name WHERE lower(btrim(league)) = old_key;
  UPDATE public.daily_stats SET league = next_name WHERE lower(btrim(league)) = old_key;
  UPDATE public.roster SET league = next_name WHERE lower(btrim(league)) = old_key;

  IF EXISTS (SELECT 1 FROM public.matches WHERE lower(btrim(league)) = old_key AND league <> next_name)
     OR EXISTS (SELECT 1 FROM public.schedules WHERE lower(btrim(league)) = old_key AND league <> next_name)
     OR EXISTS (SELECT 1 FROM public.daily_stats WHERE lower(btrim(league)) = old_key AND league <> next_name)
     OR EXISTS (SELECT 1 FROM public.roster WHERE lower(btrim(league)) = old_key AND league <> next_name) THEN
    RAISE EXCEPTION 'Some tournament records could not be renamed.' USING ERRCODE = '42501';
  END IF;
  PERFORM set_config('pubgmdb.rename_tournament_id', '', true);
END;
$$;

REVOKE EXECUTE ON FUNCTION public.rename_tournament(text, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.rename_tournament(text, text, text) TO service_role;

COMMIT;
