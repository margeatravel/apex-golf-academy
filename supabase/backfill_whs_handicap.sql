-- Backfill WHS (4 dic 2026) — correr UNA VEZ, DESPUÉS de aplicar la migración
-- 20261204090000_whs_handicap_auto.sql. NO es una migración: no se aplica solo.
--
-- ORDEN:
--   Paso 0: backfill de tees (nombres) en las 62 rondas con tees NULL.
--   Paso 1: foto de slope/rating en las rondas con tee (resuelve por nombre
--     de curso + tee, con alias ES/EN vía tee_key()).
--   Paso 2: recalc_handicap por cada alumno con rondas.
--   Paso 3: resumen para verificar cuántos obtuvieron índice y cuántas rondas
--     quedaron fuera.
--
-- DEPENDENCIA: los cursos de Valentina y Pablo NO están en la tabla compartida
-- `courses` (verificado 4 dic: lookup-golf-course NO está desplegado — la
-- función devuelve 404 — así que la búsqueda de cursos en la app tampoco
-- puede agregarlos hoy). Sin esos cursos con slope/rating, sus rondas NO
-- pueden calcular índice aunque ya tengan tee. Pasos: desplegar
-- lookup-golf-course, agregar los cursos desde la app (ManageCoursesModal),
-- y ENTONCES correr este backfill: el paso 1 resuelve lo que exista en
-- `courses` en ese momento. Lo mismo aplica a los 2 rounds de Oswaldo en
-- Turnberry Soffer y Doral Blue Monster (tees NULL en `courses`) y a The
-- Pines (tees NULL): sin slope/rating no computan.
--
-- Esperado: POCOS obtienen índice de entrada — solo Oswaldo (hasta 12 rondas
-- en Puerto Cancún) y quizá Jonathan (hasta 15) pueden calcular de inmediato;
-- Valentina (14) y Pablo (34) quedan bloqueados hasta los lookups. El resto
-- de alumnos obtiene su índice al subir rondas nuevas con tee (el trigger lo
-- calcula solo). No se inventa ningún valor: lo no resoluble queda NULL.

-- Paso 0a: Oswaldo Humberto Canto Herrera — BLANCAS (tee usual).
-- 11 rondas con tees NULL (12 de sus 14 son Puerto Cancún; las otras 2 son
-- Turnberry Soffer y Doral Blue Monster, que igual no computan por falta de
-- slope/rating en `courses`).
UPDATE public.golf_rounds
SET tees = 'BLANCAS'
WHERE student_id = '4350c63e-dbdd-428c-ad54-ec4de64b1085'
  AND tees IS NULL;

-- Paso 0b: Valentina — ROJAS (corrección: usa tees rojas, no blancas).
-- Sus 14 rondas están todas con tees NULL.
UPDATE public.golf_rounds
SET tees = 'ROJAS'
WHERE student_id = '67d7ff17-fa35-48fd-9e1c-9525cbe1f95b'
  AND tees IS NULL;

-- Paso 0c: Jonathan Brunner — BLANCAS en sus 3 rondas sin tee.
-- Sus otras 12 ya tienen tee y no se tocan.
UPDATE public.golf_rounds
SET tees = 'BLANCAS'
WHERE student_id = '861c48c0-f6b2-43e4-95a3-47f5a01a6e18'
  AND tees IS NULL;

-- Paso 0d: Pablo Gutierrez — su default guardado por curso, o NEGRAS.
-- "Si no dice nada es negras": sin default guardado, NEGRAS (no blancas).
-- Con default guardado en golf_courses (por nombre de curso): Black para
-- Galde Springs, Gibson Bay GCS, Highland Lake GCS, Whistling Straits —
-- Straits; Blue para Riverside GC y The Pines At Lindsey Wilson.
UPDATE public.golf_rounds r
SET tees = g.default_tees
FROM public.golf_courses g
WHERE r.student_id = '36124ada-09fe-4aa4-9df7-6875d976264b'
  AND r.tees IS NULL
  AND g.student_id = r.student_id
  AND g.name = r.course_name_snapshot
  AND g.default_tees IS NOT NULL;

-- Sin default guardado (Heritage Hill GC, Belle Meade CC, The Players Club
-- WT, Wildcat Creek GC, La Vista Country Club, The Pines at LW): NEGRAS.
UPDATE public.golf_rounds
SET tees = 'NEGRAS'
WHERE student_id = '36124ada-09fe-4aa4-9df7-6875d976264b'
  AND tees IS NULL;

-- Santiago Castilla: sus 2 rondas ya tienen tee. Sin cambio.

-- Paso 1a: cursos compartidos (course_id IS NULL + snapshot de nombre).
-- Casa por tee_key(): 'BLANCAS' casa con 'White', 'ROJAS' con 'Red',
-- 'NEGRAS' con 'Black', etc. Nombres duplicados en un curso (p. ej. El
-- Tinto tiene BLANCAS dos veces, una por género): se prefiere el tee del
-- género del alumno (profiles.gender; los tees con gender NULL valen para
-- todos); si el género no se conoce, el primero con slope y rating, como
-- antes. Solo se tocan rondas con slope IS NULL: para re-fotografiar una
-- ronda ya resuelta hay que limpiar su slope/rating primero.
WITH resolved AS (
  SELECT r.id AS round_id, t.slope, t.rating
  FROM public.golf_rounds r
  LEFT JOIN public.profiles p ON p.id = r.student_id
  JOIN LATERAL (
    SELECT c.tees FROM public.courses c
    WHERE c.name = r.course_name_snapshot
    ORDER BY c.id LIMIT 1
  ) cc ON true
  JOIN LATERAL (
    SELECT (e.value ->> 'slope')::numeric AS slope, (e.value ->> 'rating')::numeric AS rating
    FROM jsonb_array_elements(cc.tees) WITH ORDINALITY AS e(value, ord)
    WHERE public.tee_key(e.value ->> 'tee_name') = public.tee_key(r.tees)
      AND (e.value ->> 'slope') IS NOT NULL
      AND (e.value ->> 'rating') IS NOT NULL
      AND ((e.value ->> 'gender') IS NULL OR p.gender IS NULL OR (e.value ->> 'gender') = p.gender)
    ORDER BY CASE WHEN (e.value ->> 'gender') = p.gender THEN 0 ELSE 1 END, e.ord
    LIMIT 1
  ) t ON true
  WHERE r.tees IS NOT NULL AND r.slope IS NULL AND r.course_id IS NULL
)
UPDATE public.golf_rounds r
SET slope = resolved.slope, rating = resolved.rating
FROM resolved
WHERE r.id = resolved.round_id AND resolved.slope IS NOT NULL;

-- Paso 1b: cursos personales (slope/rating únicos del curso).
UPDATE public.golf_rounds r
SET slope = g.slope, rating = g.rating
FROM public.golf_courses g
WHERE r.course_id = g.id
  AND r.tees IS NOT NULL
  AND r.slope IS NULL
  AND g.slope IS NOT NULL
  AND g.rating IS NOT NULL;

-- Paso 2: recalcular a cada alumno con rondas.
DO $$
DECLARE
  s record;
  v_idx numeric;
BEGIN
  FOR s IN SELECT DISTINCT student_id FROM public.golf_rounds ORDER BY student_id LOOP
    v_idx := public.recalc_handicap(s.student_id);
    RAISE NOTICE 'backfill WHS: student % -> %', s.student_id, v_idx;
  END LOOP;
END $$;

-- Paso 3: resumen (corre estas consultas después del backfill).
SELECT
  (SELECT count(*) FROM public.golf_rounds) AS total_rounds,
  (SELECT count(*) FROM public.golf_rounds WHERE tees IS NULL) AS rounds_without_tee,
  (SELECT count(*) FROM public.golf_rounds WHERE slope IS NULL OR rating IS NULL) AS rounds_without_slope_rating,
  (SELECT count(*) FROM public.golf_rounds WHERE slope IS NOT NULL AND rating IS NOT NULL) AS rounds_eligible,
  (SELECT count(DISTINCT student_id) FROM public.golf_rounds) AS students_with_rounds,
  (SELECT count(*) FROM public.profiles p
    WHERE p.handicap IS NOT NULL
      AND EXISTS (SELECT 1 FROM public.handicap_history h WHERE h.user_id = p.id AND h.source = 'whs_auto')) AS students_with_whs_index;

-- Detalle por alumno: rondas, con tee, elegibles, índice.
SELECT p.id AS student_id, p.full_name, p.handicap AS whs_index,
  (SELECT count(*) FROM public.golf_rounds r WHERE r.student_id = p.id) AS rounds_total,
  (SELECT count(*) FROM public.golf_rounds r WHERE r.student_id = p.id AND r.tees IS NOT NULL) AS rounds_with_tee,
  (SELECT count(*) FROM public.golf_rounds r WHERE r.student_id = p.id AND r.slope IS NOT NULL AND r.rating IS NOT NULL) AS rounds_eligible
FROM public.profiles p
WHERE p.id IN (SELECT DISTINCT student_id FROM public.golf_rounds)
ORDER BY p.full_name;

-- Distribución de tees por alumno (verifica que el paso 0 puso lo esperado).
SELECT student_id, tees, count(*) AS rounds
FROM public.golf_rounds
GROUP BY student_id, tees
ORDER BY student_id, tees;

-- Rondas que siguen sin poder calcular (y por qué).
SELECT r.student_id, r.course_name_snapshot, r.tees, r.holes_played,
  CASE
    WHEN r.tees IS NULL THEN 'sin tee'
    WHEN NOT EXISTS (SELECT 1 FROM public.courses c WHERE c.name = r.course_name_snapshot)
      AND r.course_id IS NULL THEN 'curso no está en courses (falta lookup API)'
    WHEN r.course_id IS NOT NULL THEN 'curso personal sin slope/rating'
    ELSE 'tee sin slope/rating en courses'
  END AS motivo
FROM public.golf_rounds r
WHERE r.slope IS NULL OR r.rating IS NULL
ORDER BY r.student_id, r.played_on;
