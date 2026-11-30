// Student-facing lesson duration.
//
// A 60-minute lesson reads as "1 hora" instead of "60 min" / "60m".
// Any other duration keeps its previous rendering, so nothing else changes:
// 45 stays "45 min", 90 stays "90 min" (or "90m" with the 'm' style).
export function formatLessonDuration(minutes: number, style: 'min' | 'm' = 'min'): string {
  if (minutes === 60) return '1 hora';
  return style === 'm' ? `${minutes}m` : `${minutes} min`;
}
