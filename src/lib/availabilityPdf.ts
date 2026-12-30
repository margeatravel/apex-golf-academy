import jsPDF from 'jspdf';
import QRCode from 'qrcode';
import { supabase } from '@/integrations/supabase/client';

const SUPABASE_URL = import.meta.env.VITE_SUPABASE_URL;
const SUPABASE_KEY = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY;
const TZ = 'America/Cancun';
const SITE = 'https://www.margeagolfacademy.com';
// Real MGA design tokens (same as Academy emails / app theme).
const BG: [number, number, number] = [13, 36, 16]; // #0d2410
const CARD: [number, number, number] = [26, 46, 28]; // #1a2e1c
const GOLD: [number, number, number] = [240, 192, 64]; // #F0C040
const IVORY: [number, number, number] = [245, 240, 232]; // #F5F0E8

function todayCancunISO(): string {
  return new Date().toLocaleDateString('en-CA', { timeZone: TZ });
}
function addDaysISO(iso: string, days: number): string {
  const d = new Date(`${iso}T12:00:00-05:00`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}
function fmtDay(iso: string): string {
  const s = new Intl.DateTimeFormat('es-MX', {
    timeZone: TZ, weekday: 'long', day: 'numeric', month: 'long',
  }).format(new Date(`${iso}T12:00:00-05:00`));
  return s.charAt(0).toUpperCase() + s.slice(1);
}
function fmtTime12(t: string): string {
  const [h, m] = t.split(':').map(Number);
  const d = new Date(); d.setHours(h, m || 0, 0, 0);
  return d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', hour12: true });
}

/** Bookings open at most this many days ahead (booking_settings.max_advance_days). */
const MAX_ADVANCE_DAYS = 60;

/** "3 – 9 de enero" / "30 de diciembre – 2 de enero" */
export function fmtRangeEs(start: string, end: string): string {
  const day = (iso: string) => Number(iso.slice(8, 10));
  const month = (iso: string) => new Intl.DateTimeFormat('es-MX', { timeZone: TZ, month: 'long' })
    .format(new Date(`${iso}T12:00:00-05:00`));
  if (start === end) return `${day(start)} de ${month(start)}`;
  return start.slice(0, 7) === end.slice(0, 7)
    ? `${day(start)} – ${day(end)} de ${month(end)}`
    : `${day(start)} de ${month(start)} – ${day(end)} de ${month(end)}`;
}

/**
 * The bookable part of a calendar week: past days are dropped. Null when the
 * whole week is past or beyond the booking window.
 */
export function availabilityPdfRange(weekStart: string, weekEnd: string, today = todayCancunISO()) {
  const start = weekStart < today ? today : weekStart;
  if (weekEnd < today || start > addDaysISO(today, MAX_ADVANCE_DAYS)) return null;
  return { start, end: weekEnd };
}

/**
 * Coach-only printable PDF: free slots from `start` to `end` (the week open in the calendar),
 * sourced live from get-available-slots — the same source the student
 * booking modal uses. Every slot is a clickable deep-link that opens
 * /lessons with that date/time prefilled; availability is revalidated
 * live in the modal before confirming, so a stale PDF never books a
 * taken slot. QR at the end points to /lessons for print-and-post.
 */
export async function downloadAvailabilityPdf(start: string, end: string): Promise<number> {
  const { data: sess } = await supabase.auth.getSession();
  const r = await fetch(
    `${SUPABASE_URL}/functions/v1/get-available-slots?startDate=${start}&endDate=${end}`,
    { headers: { apikey: SUPABASE_KEY, Authorization: `Bearer ${sess.session?.access_token ?? SUPABASE_KEY}` } },
  );
  const body = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(body?.error || 'No se pudo cargar la disponibilidad');
  const days: { date: string; slots: string[] }[] = body.days ?? [];
  const byDate = new Map(days.map((d) => [d.date, d.slots]));
  const total = days.reduce((s, d) => s + d.slots.length, 0);

  const doc = new jsPDF({ unit: 'pt', format: 'a4' });
  const W = doc.internal.pageSize.getWidth();
  const H = doc.internal.pageSize.getHeight();
  const M = 42;
  const bg = () => { doc.setFillColor(...BG); doc.rect(0, 0, W, H, 'F'); };
  bg();
  doc.setTextColor(...GOLD); doc.setFont('helvetica', 'bold'); doc.setFontSize(22);
  doc.text('MARGEA GOLF ACADEMY', M, 58);
  doc.setTextColor(...IVORY); doc.setFontSize(15);
  doc.text(`Horarios disponibles · ${fmtRangeEs(start, end)}`, M, 82);
  doc.setFontSize(10); doc.setTextColor(200, 195, 180);
  const generated = new Intl.DateTimeFormat('es-MX', {
    timeZone: TZ, day: 'numeric', month: 'long', hour: 'numeric', minute: '2-digit',
  }).format(new Date());
  doc.text(`Generado el ${generated} (hora Cancún). Pica un horario para reservar.`, M, 100);
  doc.text('Disponibilidad sujeta a confirmación al reservar en la página.', M, 114);
  doc.setDrawColor(...GOLD); doc.setLineWidth(1.2); doc.line(M, 126, W - M, 126);
  let y = 144;

  for (let iso = start; iso <= end; iso = addDaysISO(iso, 1)) {
    const slots = byDate.get(iso) ?? [];
    const rows = Math.max(1, Math.ceil(slots.length / 4));
    const blockH = slots.length ? 30 + rows * 30 + 4 : 52;
    if (y + blockH > H - M) { doc.addPage(); bg(); y = M + 10; }
    doc.setFillColor(...CARD); doc.setDrawColor(...GOLD); doc.setLineWidth(0.6);
    doc.roundedRect(M, y, W - 2 * M, blockH, 8, 8, 'FD');
    doc.setTextColor(...GOLD); doc.setFont('helvetica', 'bold'); doc.setFontSize(12.5);
    doc.text(fmtDay(iso), M + 14, y + 21);
    if (!slots.length) {
      doc.setTextColor(190, 185, 170); doc.setFont('helvetica', 'normal'); doc.setFontSize(10.5);
      doc.text('Sin horarios libres', M + 14, y + 40);
    } else {
      const chipW = (W - 2 * M - 28 - 3 * 8) / 4;
      slots.forEach((slot, idx) => {
        const cx = M + 14 + (idx % 4) * (chipW + 8);
        const cy = y + 30 + Math.floor(idx / 4) * 30;
        doc.setFillColor(36, 62, 40); doc.setDrawColor(...GOLD);
        doc.roundedRect(cx, cy, chipW, 24, 6, 6, 'FD');
        doc.setTextColor(...IVORY); doc.setFont('helvetica', 'bold'); doc.setFontSize(11);
        doc.text(fmtTime12(slot), cx + chipW / 2, cy + 16, { align: 'center' });
        doc.link(cx, cy, chipW, 24, {
          url: `${SITE}/lessons?reservar=${iso}&hora=${slot.slice(0, 5)}`,
        });
      });
    }
    y += blockH + 8;
  }

  // QR to the booking page, for printing at the Range.
  if (y + 104 > H - M + 12) { doc.addPage(); bg(); y = M + 10; }
  const qr = await QRCode.toDataURL(`${SITE}/lessons`, { width: 320, margin: 1 });
  doc.addImage(qr, 'PNG', M, y, 104, 104);
  doc.link(M, y, 104, 104, { url: `${SITE}/lessons` });
  doc.setTextColor(...GOLD); doc.setFont('helvetica', 'bold'); doc.setFontSize(13);
  doc.text('Reserva tu clase', M + 122, y + 34);
  doc.setTextColor(...IVORY); doc.setFont('helvetica', 'normal'); doc.setFontSize(11);
  doc.text('Escanea el código o entra a', M + 122, y + 54);
  doc.setTextColor(...GOLD);
  doc.text('margeagolfacademy.com/lessons', M + 122, y + 72);
  doc.link(M + 122, y + 60, 220, 16, { url: `${SITE}/lessons` });

  doc.save(`horarios-disponibles-${start}.pdf`);
  return total;
}
