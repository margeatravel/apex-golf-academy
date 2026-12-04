-- WHS: mostrar el handicap manual Y el calculado (Santiago, 4 dic 2026).
--
-- Cambio respecto a 20261204090000_whs_handicap_auto.sql (NO se toca ese
-- archivo, ya aplicado): cuando el guard bloquea el auto-cálculo porque el
-- alumno tiene un handicap manual ('profile_update'), el índice calculado
-- ya no se descarta: se registra en handicap_history con source 'whs_calc'
-- ("calculado, no aplicado") para que la UI muestre AMBOS valores.
-- profiles.handicap (el manual) NO se toca en ese caso.
--
-- Reglas del guard (SIN cambio): auto-aplicable solo si profiles.handicap
-- IS NULL, sin historial, o última fila con source 'whs_auto' o 'initial'.
-- 'whs_calc' NO entra en ese conjunto: que exista una fila 'whs_calc' no
-- hace que el siguiente recalc aplique el cálculo; 'whs_calc' y
-- 'profile_update' bloquean el auto-apply por igual. La fila 'whs_calc'
-- solo se inserta si el valor calculado cambió respecto a la última fila
-- 'whs_calc' (o no hay ninguna).
--
-- Retorno: recalc_handicap ahora devuelve el índice calculado siempre que
-- haya N >= 3 diferenciales (aplicado o solo referencia); NULL solo si
-- N < 3 o si hubo error. Antes devolvía NULL cuando el handicap era manual.
--
-- N < 3 y bloqueado: no se hace nada (una fila 'whs_calc' vieja, si la hay,
-- queda como última referencia calculada; el historial es append-only y
-- nunca se borra).
--
-- Seguridad: igual que antes — SECURITY DEFINER, EXCEPTION con RAISE
-- WARNING (el cálculo nunca rompe el guardado de la ronda), EXECUTE solo
-- service_role (revocado a PUBLIC).

-- 1. recalc_handicap con registro 'whs_calc' cuando el guard bloquea.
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
  v_last_calc numeric;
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
  -- 'whs_calc' NO está en la lista: una referencia calculada no habilita
  -- el auto-apply en el siguiente recalc.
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

  -- Escribe solo si cambió. Gestionable: aplica el índice (profiles +
  -- 'whs_auto'). Bloqueado (manual): deja el manual intacto y registra
  -- el calculado como referencia ('whs_calc'), solo si cambió.
  IF v_managed
    AND EXISTS (SELECT 1 FROM public.profiles WHERE id = p_student)
    AND v_current IS DISTINCT FROM v_index THEN
    PERFORM set_config('whs.auto_recalc', 'on', true);
    UPDATE public.profiles SET handicap = v_index WHERE id = p_student;
    PERFORM set_config('whs.auto_recalc', 'off', true);
    INSERT INTO public.handicap_history (user_id, handicap, recorded_at, source)
    VALUES (p_student, v_index, now(), 'whs_auto');
  ELSIF NOT v_managed
    AND EXISTS (SELECT 1 FROM public.profiles WHERE id = p_student) THEN
    SELECT handicap INTO v_last_calc
    FROM public.handicap_history
    WHERE user_id = p_student AND source = 'whs_calc'
    ORDER BY recorded_at DESC, id DESC
    LIMIT 1;
    IF v_last_calc IS DISTINCT FROM v_index THEN
      INSERT INTO public.handicap_history (user_id, handicap, recorded_at, source)
      VALUES (p_student, v_index, now(), 'whs_calc');
    END IF;
  END IF;
  RETURN v_index;
EXCEPTION
  WHEN OTHERS THEN
    -- El cálculo nunca debe romper el guardado de la ronda.
    RAISE WARNING 'recalc_handicap failed for student %: %', p_student, SQLERRM;
    RETURN NULL;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.recalc_handicap(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.recalc_handicap(uuid) TO service_role;

-- 2. Recalcular una vez a cada alumno con rondas (p. ej. Oswaldo: su manual
-- queda intacto y el calculado se registra como 'whs_calc').
DO $$
DECLARE
  s record;
  v_idx numeric;
BEGIN
  FOR s IN SELECT DISTINCT student_id FROM public.golf_rounds ORDER BY student_id LOOP
    v_idx := public.recalc_handicap(s.student_id);
    RAISE NOTICE 'whs show-both: student % -> %', s.student_id, v_idx;
  END LOOP;
END $$;

-- 3. Verificación: handicap aplicado vs último calculado (solo referencia).
SELECT p.id AS student_id, p.full_name, p.handicap AS aplicado,
  (SELECT h.handicap FROM public.handicap_history h
    WHERE h.user_id = p.id AND h.source = 'whs_calc'
    ORDER BY h.recorded_at DESC, h.id DESC LIMIT 1) AS whs_calculado,
  (SELECT h.source FROM public.handicap_history h
    WHERE h.user_id = p.id
    ORDER BY h.recorded_at DESC, h.id DESC LIMIT 1) AS ultima_fuente
FROM public.profiles p
WHERE p.id IN (SELECT DISTINCT student_id FROM public.golf_rounds)
ORDER BY p.full_name;
