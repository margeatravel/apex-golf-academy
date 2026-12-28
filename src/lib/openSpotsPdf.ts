import jsPDF from 'jspdf';
import QRCode from 'qrcode';

export interface OpenSpot { weekday: number; start_time: string; duration_minutes?: number | null }

interface TakenSlot {
  weekday: number; start_time: string; duration_minutes?: number | null;
  paused_until?: string | null; ends_on?: string | null;
  pending_weekday?: number | null; pending_start_time?: string | null;
}

const toMin = (t: string) => { const [h, m] = t.split(':').map(Number); return h * 60 + (m || 0); };

/**
 * Open weekly spots that can really be offered: drops the ones overlapping a
 * student's fixed time (or the time they are moving to). A student paused with
 * no return date (2099 sentinel) does not hold the time once it is posted open.
 */
export function freeOpenSpots(open: OpenSpot[], taken: TakenSlot[], today: string): OpenSpot[] {
  const held = taken
    .filter((s) => !(s.paused_until && s.paused_until >= '2099-01-01') && !(s.ends_on && s.ends_on < today))
    .flatMap((s) => {
      const len = s.duration_minutes || 60;
      const legs = [{ day: s.weekday, from: toMin(s.start_time), len }];
      if (s.pending_weekday != null || s.pending_start_time) {
        legs.push({ day: s.pending_weekday ?? s.weekday, from: toMin(s.pending_start_time ?? s.start_time), len });
      }
      return legs;
    });
  const seen = new Set<string>();
  return open
    .filter((o) => {
      const from = toMin(o.start_time);
      const to = from + (o.duration_minutes || 60);
      const key = `${o.weekday}-${from}`;
      if (seen.has(key) || held.some((h) => h.day === o.weekday && h.from < to && h.from + h.len > from)) return false;
      seen.add(key);
      return true;
    })
    .sort((a, b) => ((a.weekday + 6) % 7) - ((b.weekday + 6) % 7) || toMin(a.start_time) - toMin(b.start_time));
}

const DAYS = ['Domingo', 'Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado'];
const URL = 'https://www.margeagolfacademy.com/lessons/fixed-schedule';
type RGB = [number, number, number];
const BG: RGB = [13, 36, 16];
const CARD: RGB = [26, 46, 28];
const GOLD: RGB = [240, 192, 64];
const IVORY: RGB = [245, 240, 232];
const MUTED: RGB = [200, 195, 180];

const time12 = (t: string) => {
  const [h, m] = t.split(':').map(Number);
  return `${((h + 11) % 12) + 1}:${String(m || 0).padStart(2, '0')} ${h >= 12 ? 'pm' : 'am'}`;
};

/** Shareable PDF of open weekly spots, grouped by day. Never has student names. */
export async function buildOpenSpotsPdf(spots: OpenSpot[], dateLabel: string): Promise<Blob> {
  const doc = new jsPDF({ unit: 'pt', format: 'a4' });
  const W = doc.internal.pageSize.getWidth();
  const H = doc.internal.pageSize.getHeight();
  const M = 42;
  const bg = () => { doc.setFillColor(...BG); doc.rect(0, 0, W, H, 'F'); };
  bg();
  doc.setTextColor(...GOLD); doc.setFont('helvetica', 'bold'); doc.setFontSize(22);
  doc.text('MARGEA GOLF ACADEMY', M, 58);
  doc.setTextColor(...IVORY); doc.setFontSize(15);
  doc.text('Horarios fijos disponibles', M, 82);
  doc.setFont('helvetica', 'normal'); doc.setFontSize(10); doc.setTextColor(...MUTED);
  doc.text('Tu clase cada semana, el mismo día y a la misma hora.', M, 100);
  doc.text(`Actualizado el ${dateLabel}. Sujeto a disponibilidad al reservar.`, M, 114);
  doc.setDrawColor(...GOLD); doc.setLineWidth(1.2); doc.line(M, 126, W - M, 126);
  let y = 152;

  for (const day of [1, 2, 3, 4, 5, 6, 0]) {
    const list = spots.filter((s) => s.weekday === day);
    if (!list.length) continue;
    const blockH = 40 + Math.ceil(list.length / 4) * 30;
    if (y + blockH > H - M) { doc.addPage(); bg(); y = M + 10; }
    doc.setFillColor(...CARD); doc.setDrawColor(...GOLD); doc.setLineWidth(0.6);
    doc.roundedRect(M, y, W - 2 * M, blockH, 8, 8, 'FD');
    doc.setTextColor(...GOLD); doc.setFont('helvetica', 'bold'); doc.setFontSize(12.5);
    doc.text(DAYS[day], M + 14, y + 21);
    const chipW = (W - 2 * M - 28 - 3 * 8) / 4;
    list.forEach((s, i) => {
      const x = M + 14 + (i % 4) * (chipW + 8);
      const cy = y + 30 + Math.floor(i / 4) * 30;
      doc.setFillColor(36, 62, 40); doc.setDrawColor(...GOLD);
      doc.roundedRect(x, cy, chipW, 24, 6, 6, 'FD');
      doc.setTextColor(...IVORY); doc.setFontSize(11);
      const mins = s.duration_minutes || 60;
      doc.text(time12(s.start_time) + (mins === 60 ? '' : ` · ${mins} min`), x + chipW / 2, cy + 16, { align: 'center' });
    });
    y += blockH + 12;
  }

  if (y + 110 > H - M) { doc.addPage(); bg(); y = M + 10; }
  doc.addImage(await QRCode.toDataURL(URL, { width: 320, margin: 1 }), 'PNG', M, y, 104, 104);
  doc.link(M, y, 104, 104, { url: URL });
  doc.setTextColor(...GOLD); doc.setFont('helvetica', 'bold'); doc.setFontSize(13);
  doc.text('Aparta tu horario fijo', M + 122, y + 40);
  doc.setTextColor(...IVORY); doc.setFont('helvetica', 'normal'); doc.setFontSize(11);
  doc.text('Escanea el código o entra a margeagolfacademy.com', M + 122, y + 60);
  doc.link(M + 122, y + 48, 280, 16, { url: URL });
  return doc.output('blob');
}
