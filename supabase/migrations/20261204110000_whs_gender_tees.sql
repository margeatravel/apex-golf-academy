-- WHS: tees por género (male/female) — 4 dic 2026.
--
-- BUG: GolfCourseAPI devuelve los tees agrupados por género
-- { male: [...], female: [...] }. La función lookup-golf-course los juntaba
-- (male primero, female segundo) y BORRABA el género, así que cada nombre de
-- tee aparece dos veces en courses.tees sin etiqueta. Tanto el snapshot del
-- cliente (LogRoundModal.resolveTeeRating) como el backfill (Paso 1a) toman
-- el PRIMER match = el tee de hombre. Correcto para alumnos, MAL para
-- alumnas: el índice 5.7 de Valentina se calculó con los rojos de hombre
-- (Red 117/64.8) en vez de los de mujer (Red 112/68.1); su índice real es
-- más bajo. Pablo (-1.8), Jonathan (16.6), Oswaldo (27.7 manual) y Santiago
-- (5.0) no se ven afectados (tees de hombre o cursos de un solo juego).
--
-- ESTA MIGRACIÓN:
--   (a) profiles.gender ('male' | 'female', sin default).
--   (b) Género de los 5 alumnos con rondas.
--   (c) Etiqueta gender en los tees YA guardados en public.courses: dentro de
--       cada curso, cuando un mismo tee_key() aparece dos veces, el primero
--       es hombre y el segundo mujer (el merge de la función siempre guardó
--       male primero). Se VERIFICA con el rating: el rating de mujer desde el
--       mismo tee es MAYOR que el de hombre, así que solo se etiqueta el par
--       cuando rating1 < rating2; si no se cumple, el tee queda con gender
--       NULL (fallback = comportamiento viejo, nunca un etiquetado inventado).
--       Evidencia del orden male-primero en esta misma tabla (respaldo
--       19 nov 2026): El Cristo BLANCAS 68.6 -> 75.0, Tres Marias BLANCAS
--       70.9 -> 76.7, La Vista BLANCAS 70.8 -> 77.4, El Tinto BLANCAS
--       71.0 -> 75.9, Puerto Cancún AMARILLAS 68.7 -> 73.2 — en los 5 casos
--       el primero es el menor. Los objetos basura {tee_name: 'female' /
--       'male', slope: null, rating: null} (The Pines At Lindsey Wilson,
--       Whistling Straits — Straits, Trump Doral, Turnberry) quedan fuera:
--       tienen slope/rating NULL y su nombre es literalmente 'female'/'male'.
--   El backfill (Paso 1a) y el cliente se actualizan aparte para preferir el
--   tee del género del alumno. NO se toca la fórmula WHS, el guard ni el
--   trigger (migraciones 20261204090000 / 20261204100000 intactas).
--   NOTA: las rondas de Valentina YA tienen slope/rating con el tee de
--   hombre guardado; al re-correr el backfill hay que limpiarles el snapshot
--   primero (slope/rating a NULL) o el Paso 1a las salta (solo toca rondas
--   con slope IS NULL).

-- (a) Columna gender en profiles.
ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS gender text CHECK (gender IN ('male', 'female'));

-- (b) Género de los 5 alumnos con rondas.
UPDATE public.profiles SET gender = 'female'
WHERE id = '67d7ff17-fa35-48fd-9e1c-9525cbe1f95b'; -- Valentina

UPDATE public.profiles SET gender = 'male'
WHERE id IN (
  '861c48c0-f6b2-43e4-95a3-47f5a01a6e18', -- Jonathan Brunner
  '4350c63e-dbdd-428c-ad54-ec4de64b1085', -- Oswaldo Canto
  '36124ada-09fe-4aa4-9df7-6875d976264b', -- Pablo Gutierrez
  '13480fb4-e4d2-423c-b035-c65846b061fc'  -- Santiago Castilla
);

-- (c) Etiquetar gender en los tees ya guardados (solo pares que cumplen
-- rating1 < rating2; el resto queda NULL y se comporta como antes).
WITH elems AS (
  SELECT
    c.id AS course_id,
    e.ord,
    e.value,
    public.tee_key(e.value ->> 'tee_name') AS k,
    row_number() OVER (
      PARTITION BY c.id, public.tee_key(e.value ->> 'tee_name') ORDER BY e.ord
    ) AS occ,
    count(*) OVER (
      PARTITION BY c.id, public.tee_key(e.value ->> 'tee_name')
    ) AS cnt,
    (e.value ->> 'rating')::numeric AS rating
  FROM public.courses c,
    LATERAL jsonb_array_elements(c.tees) WITH ORDINALITY AS e(value, ord)
),
paired AS (
  SELECT
    course_id, k,
    max(cnt) AS cnt,
    max(rating) FILTER (WHERE occ = 1) AS r1,
    max(rating) FILTER (WHERE occ = 2) AS r2
  FROM elems
  GROUP BY course_id, k
),
rebuilt AS (
  SELECT
    el.course_id,
    jsonb_agg(
      CASE
        WHEN (el.value ->> 'gender') IS NOT NULL THEN el.value
        WHEN lower(trim(el.value ->> 'tee_name')) IN ('female', 'male') THEN el.value
        WHEN (el.value ->> 'slope') IS NULL OR (el.value ->> 'rating') IS NULL THEN el.value
        WHEN p.cnt = 2 AND p.r1 IS NOT NULL AND p.r2 IS NOT NULL AND p.r1 < p.r2 AND el.occ = 1
          THEN el.value || '{"gender": "male"}'::jsonb
        WHEN p.cnt = 2 AND p.r1 IS NOT NULL AND p.r2 IS NOT NULL AND p.r1 < p.r2 AND el.occ = 2
          THEN el.value || '{"gender": "female"}'::jsonb
        ELSE el.value
      END
      ORDER BY el.ord
    ) AS new_tees
  FROM elems el
  JOIN paired p ON p.course_id = el.course_id AND p.k = el.k
  GROUP BY el.course_id
)
UPDATE public.courses c
SET tees = r.new_tees
FROM rebuilt r
WHERE c.id = r.course_id
  AND c.tees IS DISTINCT FROM r.new_tees;

-- Verificación: género asignado a los 5 alumnos.
SELECT id, full_name, gender FROM public.profiles
WHERE id IN (
  '67d7ff17-fa35-48fd-9e1c-9525cbe1f95b',
  '861c48c0-f6b2-43e4-95a3-47f5a01a6e18',
  '4350c63e-dbdd-428c-ad54-ec4de64b1085',
  '36124ada-09fe-4aa4-9df7-6875d976264b',
  '13480fb4-e4d2-423c-b035-c65846b061fc'
)
ORDER BY full_name;

-- Verificación: tees etiquetados por curso.
SELECT c.name,
  (SELECT count(*) FROM jsonb_array_elements(c.tees) e WHERE e ->> 'gender' = 'male') AS male_tees,
  (SELECT count(*) FROM jsonb_array_elements(c.tees) e WHERE e ->> 'gender' = 'female') AS female_tees,
  (SELECT count(*) FROM jsonb_array_elements(c.tees) e WHERE e ->> 'gender' IS NULL) AS untagged_tees
FROM public.courses c
ORDER BY c.name;

-- Verificación: pares duplicados con valores que quedaron SIN etiquetar
-- (el patrón rating1 < rating2 no se cumplió) — si Heritage Hill GC /
-- Gibson Bay GCS / Highland Lake GCS aparecen aquí, NO se etiquetaron y el
-- backfill seguirá tomando el primer match para esos cursos.
SELECT c.name, public.tee_key(e.value ->> 'tee_name') AS tee,
  count(*) AS veces,
  string_agg((e.value ->> 'rating'), ' / ') AS ratings
FROM public.courses c,
  LATERAL jsonb_array_elements(c.tees) WITH ORDINALITY AS e(value, ord)
WHERE (e.value ->> 'gender') IS NULL
  AND (e.value ->> 'slope') IS NOT NULL
GROUP BY c.name, public.tee_key(e.value ->> 'tee_name')
HAVING count(*) > 1
ORDER BY c.name, tee;
