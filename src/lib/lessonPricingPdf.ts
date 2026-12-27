import jsPDF from 'jspdf';
import flyerUrl from '@/assets/marketing/lesson-pricing-flyer.jpg';

export interface LessonPricingPdfData {
  individual_price: number;
  pro_individual_price: number;
  packages: { lessons: number; price: number; pro_price: number }[];
}

// The flyer artwork is Santiago's own design with only the numbers removed.
// Its labels ("10 CLASES"…) are part of the image, so these sizes are fixed.
const PAGE: [number, number] = [578.88, 800.16];
const PACKAGE_ROWS = [
  { lessons: 10, top: 1785, each: 1868 },
  { lessons: 20, top: 1975, each: 2058 },
  { lessons: 30, top: 2165, each: 2248 },
];
const PX = 0.24; // artwork is 300 dpi
const PRICE_X = 964 * PX;
const EACH_X = 554.5 * PX;
const WHITE = [236, 237, 231] as const;
const GOLD = [206, 174, 48] as const;

const money = (pesos: number) => `$${Math.round(pesos).toLocaleString('en-US')}`;

/** Why the saved prices cannot be shown on the flyer, or null when they can. */
export function lessonPricingPdfIssue(pricing: LessonPricingPdfData): string | null {
  const sizes = (pricing.packages ?? []).map(pkg => pkg.lessons).sort((a, b) => a - b).join(',');
  if (sizes !== '10,20,30') return 'El diseño del PDF es para paquetes de 10, 20 y 30 clases';
  if (!(pricing.individual_price > 0) || pricing.packages.some(pkg => !(pkg.price > 0))) return 'Falta un precio por guardar';
  return null;
}

export async function createLessonPricingPdf(pricing: LessonPricingPdfData): Promise<Blob> {
  const response = await fetch(flyerUrl);
  if (!response.ok) throw new Error(`flyer ${response.status}`);
  const artwork = new Uint8Array(await response.arrayBuffer());

  const doc = new jsPDF({ unit: 'pt', format: PAGE });
  doc.setProperties({ title: 'Margea Golf Academy - Precios de clases' });
  doc.addImage(artwork, 'JPEG', 0, 0, PAGE[0], PAGE[1]);

  const drawPrice = (price: number, proPrice: number, top: number) => {
    doc.setFont('helvetica', 'bold'); doc.setFontSize(10); doc.setTextColor(...WHITE);
    doc.text(money(price), PRICE_X, (top + 33) * PX, { align: 'center' });
    doc.setFont('helvetica', 'normal'); doc.setFontSize(6); doc.setTextColor(...GOLD);
    doc.text(proPrice > 0 ? `MXN   |   Pro ${money(proPrice)}` : 'MXN', PRICE_X, (top + 78) * PX, { align: 'center' });
  };

  drawPrice(pricing.individual_price, pricing.pro_individual_price, 1595);
  PACKAGE_ROWS.forEach(({ lessons, top, each }) => {
    const pkg = pricing.packages.find(item => item.lessons === lessons);
    if (!pkg) throw new Error(`missing package ${lessons}`);
    drawPrice(pkg.price, pkg.pro_price, top);
    doc.setFontSize(7.5);
    doc.text(`${money(pkg.price / lessons)} C/U`, EACH_X, (each + 25) * PX, { align: 'center' });
  });
  return doc.output('blob');
}
