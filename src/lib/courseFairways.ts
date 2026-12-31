/** Fairways (hoyos par 4 y par 5) por campo. Un campo sin ficha aquí usa el
 * estándar: 14 en 18 hoyos, 7 en 9. */
const COURSE_FAIRWAYS: { match: RegExp; front: number; back: number }[] = [
  // Puerto Cancún: par 3 en 5, 8 | 13, 15, 16 → 7 + 6 = 13.
  { match: /puerto cancun/, front: 7, back: 6 },
];

export function fairwaysForRound(
  courseName: string | null | undefined,
  holesPlayed: number,
  nineSide?: 'front' | 'back' | null,
): number {
  const name = (courseName ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  const { front, back } = COURSE_FAIRWAYS.find((c) => c.match.test(name)) ?? { front: 7, back: 7 };
  if (holesPlayed === 9) return nineSide === 'back' ? back : front;
  return front + back;
}
