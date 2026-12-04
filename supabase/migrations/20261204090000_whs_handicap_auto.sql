-- WHS Handicap Index automático desde las rondas (Santiago, 4 dic 2026).
--
-- Qué hace:
-- 1. golf_rounds gana slope y rating (foto del tee al guardar la ronda).
-- 2. tee_key(): normaliza nombres de tee ES/EN para casar rondas con cursos.
-- 3. recalc_handicap(student) calcula el índice WHS (regla 5.2) con las
--    últimas 20 rondas elegibles y escribe profiles.handicap + historial.
-- 4. Un trigger en golf_rounds lo recalcula solo en cada INSERT/UPDATE/DELETE.
--
-- Fórmula (WHS, sin hoyo por hoyo no hay ajuste de doble bogey neto: se usa
-- el score total tal cual):
--   diferencial = (score - rating) * 113 / slope
--   9 hoyos: dos rondas seguidas (orden cronológico) se combinan en un
--   diferencial de 18: score = s1+s2, rating = (r1+r2)/2, slope = (sl1+sl2)/2.
--   El snapshot guarda el rating de 18 hoyos del tee, así que para una ronda
--   de 9 se usa la mitad (el rating de 9 hoyos es ~la mitad del de 18; los
--   ratings por nueve no están publicados en la API). Una ronda de 9 sin
--   pareja se ignora.
--   N diferenciales -> mejores K con ajuste (tabla WHS 5.2):
--     3->1/-2.0, 4->1/-1.0, 5->1/0, 6->2/-1.0, 7-8->2, 9-11->3,
--     12-14->4, 15-16->5, 17-18->6, 19->7, 20->8.
--   índice = (promedio de los mejores K + ajuste) * 0.96, redondeado a 1 decimal.
--   Sin tope: se permiten índices negativos (plus handicaps).
--   NO incluye: Playing Conditions Calculation, soft/hard cap, ni reducción
--   por score excepcional (eso requiere historial de PCC y low index).
--
-- Protección del handicap manual:
--   El trigger SOLO actualiza handicaps que él mismo calculó o que no tienen
--   dueño humano: profiles.handicap IS NULL, sin historial, o última fila de
--   handicap_history con source 'whs_auto' o 'initial'. 'initial' es el seed
--   de la migración de marzo 2026 (valor de onboarding, rango auto-reportado),
--   NO un bloqueo deliberado: un cambio manual posterior ('profile_update',
--   lo escribe el trigger on_handicap_change al editar el perfil) bloquea el
--   auto-cálculo hasta que un coach lo borre (handicap NULL). Para volver al
--   comportamiento estricto (no tocar valores de onboarding), quitar
--   'initial' de la lista en v_managed.
--   Si N < 3 no hay índice: solo se borra profiles.handicap si era auto
--   (nunca se borra un manual) y no se escribe fila de historial
--   (handicap_history.handicap es NOT NULL).
--
-- El trigger existente on_handicap_change registra cada cambio de
-- profiles.handicap en el historial con source 'profile_update'. Para que el
-- auto-cálculo no duplique filas, recalc marca la transacción con
-- whs.auto_recalc='on' y record_handicap_change lo respeta (no inserta la
-- fila 'profile_update'; recalc inserta su propia fila 'whs_auto').
--
-- Seguridad: recalc es SECURITY DEFINER (el trigger corre con RLS activa) y
-- nunca hace fallar el INSERT/UPDATE/DELETE de la ronda: cualquier error se
-- traga con RAISE WARNING. EXECUTE revocado a PUBLIC: solo el trigger y
-- service_role/postgres pueden llamarla (un alumno no puede recalcular el
-- handicap de otro).

-- 1. Columnas snapshot en golf_rounds.
ALTER TABLE public.golf_rounds
  ADD COLUMN IF NOT EXISTS slope numeric,
  ADD COLUMN IF NOT EXISTS rating numeric;

-- 2. Normaliza un nombre de tee a una clave canónica (ES/EN, sin mayúsculas):
-- White/Blancas/Blanco -> 'white', Red/Rojas/Rojo -> 'red',
-- Black/Negras/Negro -> 'black', Blue/Azules/Azul -> 'blue',
-- Yellow/Amarillas/Amarillo -> 'yellow', Gold/Doradas/Dorado -> 'gold',
-- Green/Verdes/Verde -> 'green', Grey/Gray/Grises/Gris -> 'gray'.
-- Cualquier otro nombre se usa tal cual (minúsculas, sin espacios).
-- Se usa en el backfill para casar el tee guardado en la ronda con los tees
-- del curso cuando vienen en otro idioma (API en inglés vs nombres en español).
CREATE OR REPLACE FUNCTION public.tee_key(p_name text)
  RETURNS text
  LANGUAGE sql
  IMMUTABLE
AS $$
  SELECT CASE lower(trim(coalesce(p_name, '')))
    WHEN 'blancas' THEN 'white'
    WHEN 'blanco' THEN 'white'
    WHEN 'white' THEN 'white'
    WHEN 'rojas' THEN 'red'
    WHEN 'rojo' THEN 'red'
    WHEN 'red' THEN 'red'
    WHEN 'negras' THEN 'black'
    WHEN 'negro' THEN 'black'
    WHEN 'black' THEN 'black'
    WHEN 'azules' THEN 'blue'
    WHEN 'azul' THEN 'blue'
    WHEN 'blue' THEN 'blue'
    WHEN 'amarillas' THEN 'yellow'
    WHEN 'amarillo' THEN 'yellow'
    WHEN 'yellow' THEN 'yellow'
    WHEN 'doradas' THEN 'gold'
    WHEN 'dorado' THEN 'gold'
    WHEN 'gold' THEN 'gold'
    WHEN 'verdes' THEN 'green'
    WHEN 'verde' THEN 'green'
    WHEN 'green' THEN 'green'
    WHEN 'grises' THEN 'gray'
    WHEN 'gris' THEN 'gray'
    WHEN 'grey' THEN 'gray'
    WHEN 'gray' THEN 'gray'
    ELSE lower(trim(coalesce(p_name, '')))
  END;
$$;

-- 3. El trigger existente no duplica la fila del historial en auto-cálculo.
CREATE OR REPLACE FUNCTION public.record_handicap_change()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path TO 'public'
AS $$
BEGIN
  -- Auto-cálculo WHS: recalc_handicap inserta su propia fila 'whs_auto'.
  IF current_setting('whs.auto_recalc', true) = 'on' THEN
    RETURN NEW;
  END IF;
  IF NEW.handicap IS DISTINCT FROM OLD.handicap AND NEW.handicap IS NOT NULL THEN
    INSERT INTO public.handicap_history (user_id, handicap, source)
    VALUES (NEW.id, NEW.handicap, 'profile_update');
  END IF;
  RETURN NEW;
END;
$$;

-- 4. Cálculo del índice WHS.
CREATE OR REPLACE FUNCTION public.recalc_handicap(p_student uuid)
  RETURNS numeric
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path TO 'public'
AS $$
DECLARE
  v_diffs numeric[] := ARRAY[]::numeric[];
  v_n int;
  v_k int := 0;
  v_adj numeric := 0;
  v_avg numeric;
  v_index numeric;
  v_current numeric;
  v_last_source text;
  v_managed boolean;
  r record;
  v_pend_score numeric := NULL;
  v_pend_rating numeric := NULL;
  v_pend_slope numeric := NULL;
BEGIN
  -- Últimas 40 rondas elegibles (40 = 20 diferenciales si todas fueran de 9),
  -- recorridas en orden cronológico para parear las de 9 hoyos.
  FOR r IN
    SELECT total_score, rating, slope, holes_played
    FROM (
      SELECT total_score, rating, slope, holes_played, played_on, created_at, id
      FROM public.golf_rounds
      WHERE student_id = p_student
        AND slope IS NOT NULL AND rating IS NOT NULL
      ORDER BY played_on DESC, created_at DESC, id DESC
      LIMIT 40
    ) s
    ORDER BY played_on ASC, created_at ASC, id ASC
  LOOP
    IF r.holes_played = 18 THEN
      v_diffs := array_append(v_diffs, (r.total_score - r.rating) * 113.0 / r.slope);
    ELSIF r.holes_played = 9 THEN
      IF v_pend_score IS NULL THEN
        v_pend_score := r.total_score;
        -- El snapshot es el rating de 18 hoyos: el de 9 es ~la mitad.
        v_pend_rating := r.rating / 2.0;
        v_pend_slope := r.slope;
      ELSE
        v_diffs := array_append(v_diffs,
          ((v_pend_score + r.total_score) - (v_pend_rating + r.rating / 2.0)) * 113.0 / ((v_pend_slope + r.slope) / 2.0));
        v_pend_score := NULL;
        v_pend_rating := NULL;
        v_pend_slope := NULL;
      END IF;
    END IF;
  END LOOP;
  -- Una ronda de 9 sin pareja se ignora.

  -- Solo los 20 diferenciales más recientes.
  IF coalesce(array_length(v_diffs, 1), 0) > 20 THEN
    v_diffs := v_diffs[array_length(v_diffs, 1) - 19 : array_length(v_diffs, 1)];
  END IF;
  v_n := coalesce(array_length(v_diffs, 1), 0);

  SELECT handicap INTO v_current FROM public.profiles WHERE id = p_student;
  SELECT source INTO v_last_source
  FROM public.handicap_history
  WHERE user_id = p_student
  ORDER BY recorded_at DESC, id DESC
  LIMIT 1;
  -- Auto-gestionable: sin handicap, sin historial, o último valor auto/seed.
  v_managed := v_current IS NULL
    OR v_last_source IS NULL
    OR v_last_source IN ('whs_auto', 'initial');

  IF v_n < 3 THEN
    -- Sin índice: solo se borra si era auto (nunca un manual).
    IF v_managed AND v_current IS NOT NULL THEN
      PERFORM set_config('whs.auto_recalc', 'on', true);
      UPDATE public.profiles SET handicap = NULL WHERE id = p_student;
      PERFORM set_config('whs.auto_recalc', 'off', true);
      -- Sin fila de historial: handicap_history.handicap es NOT NULL.
    END IF;
    RETURN NULL;
  END IF;

  -- Tabla WHS 5.2: N -> (mejores K, ajuste).
  v_k := CASE
    WHEN v_n <= 5 THEN 1
    WHEN v_n = 6 THEN 2
    WHEN v_n <= 8 THEN 2
    WHEN v_n <= 11 THEN 3
    WHEN v_n <= 14 THEN 4
    WHEN v_n <= 16 THEN 5
    WHEN v_n <= 18 THEN 6
    WHEN v_n = 19 THEN 7
    ELSE 8
  END;
  v_adj := CASE
    WHEN v_n = 3 THEN -2.0
    WHEN v_n = 4 THEN -1.0
    WHEN v_n = 6 THEN -1.0
    ELSE 0
  END;

  SELECT avg(d) INTO v_avg
  FROM (SELECT unnest(v_diffs) AS d ORDER BY d ASC LIMIT v_k) s;
  v_index := round((v_avg + v_adj) * 0.96, 1);

  -- Solo escribe si cambió; devuelve NULL si el handicap es manual.
  IF v_managed
    AND EXISTS (SELECT 1 FROM public.profiles WHERE id = p_student)
    AND v_current IS DISTINCT FROM v_index THEN
    PERFORM set_config('whs.auto_recalc', 'on', true);
    UPDATE public.profiles SET handicap = v_index WHERE id = p_student;
    PERFORM set_config('whs.auto_recalc', 'off', true);
    INSERT INTO public.handicap_history (user_id, handicap, recorded_at, source)
    VALUES (p_student, v_index, now(), 'whs_auto');
  END IF;
  RETURN CASE WHEN v_managed THEN v_index ELSE NULL END;
EXCEPTION
  WHEN OTHERS THEN
    -- El cálculo nunca debe romper el guardado de la ronda.
    RAISE WARNING 'recalc_handicap failed for student %: %', p_student, SQLERRM;
    RETURN NULL;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.recalc_handicap(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.recalc_handicap(uuid) TO service_role;

-- 5. Trigger: recalcular solo al guardar/editar/borrar una ronda.
CREATE OR REPLACE FUNCTION public.trg_golf_rounds_recalc_handicap()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path TO 'public'
AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    PERFORM public.recalc_handicap(OLD.student_id);
    RETURN OLD;
  END IF;
  PERFORM public.recalc_handicap(NEW.student_id);
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS golf_rounds_recalc_handicap ON public.golf_rounds;
CREATE TRIGGER golf_rounds_recalc_handicap
  AFTER INSERT OR UPDATE OR DELETE ON public.golf_rounds
  FOR EACH ROW EXECUTE FUNCTION public.trg_golf_rounds_recalc_handicap();
