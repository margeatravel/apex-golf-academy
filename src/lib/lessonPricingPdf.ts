import jsPDF from 'jspdf';
import flyerUrl from '@/assets/marketing/lesson-pricing-flyer.jpg';
import { PRO_BASE_MONTHS, PRO_PRICE_STEPS, PRO_STEP_MONTHS } from './proPriceSteps';
import friendsFamilyFlyerUrl from '@/assets/marketing/lesson-pricing-flyer-ff.jpg';

export interface LessonPricingPdfData {
  individual_price: number;
  pro_individual_price: number;
  packages: { lessons: number; price: number; pro_price: number }[];
}

// The flyer artwork is Santiago's own design with only the numbers removed.
// Its labels ("10 CLASES"…) are part of the image, so these sizes are fixed.
const PAGE: [number, number] = [578.88, 800.16];
// The Friends and Family artwork has room below for the Pro explanation.
const FF_PAGE: [number, number] = [578.88, 953.76];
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

export interface PricingFlyerVariant {
  /** Text of the gold label under the title. */
  badge: string;
  title: string;
}

export async function createLessonPricingPdf(pricing: LessonPricingPdfData, variant?: PricingFlyerVariant): Promise<Blob> {
  const response = await fetch(variant ? friendsFamilyFlyerUrl : flyerUrl);
  if (!response.ok) throw new Error(`flyer ${response.status}`);
  const artwork = new Uint8Array(await response.arrayBuffer());

  const proOffers = [
    { name: '1 clase', price: pricing.individual_price, pro: pricing.pro_individual_price },
    ...pricing.packages.map(pkg => ({ name: `${pkg.lessons} clases`, price: pkg.price, pro: pkg.pro_price })),
  ].filter(offer => offer.pro > 0);
  // Without Pro prices there is nothing to explain: the page ends at the flyer.
  const explainPro = !!variant && proOffers.length > 0;
  const page = explainPro ? FF_PAGE : PAGE;
  const doc = new jsPDF({ unit: 'pt', format: page });
  doc.setProperties({ title: variant?.title ?? 'Margea Golf Academy - Precios de clases' });
  doc.addImage(artwork, 'JPEG', 0, 0, PAGE[0], variant ? FF_PAGE[1] : PAGE[1]);

  if (variant) {
    doc.setFont('helvetica', 'bold'); doc.setFontSize(9);
    const spacing = 1;
    const textWidth = doc.getTextWidth(variant.badge) + spacing * (variant.badge.length - 1);
    doc.setFillColor(240, 192, 64);
    doc.roundedRect(32, 244.5, textWidth + 20, 20, 10, 10, 'F');
    doc.setTextColor(27, 58, 44);
    doc.text(variant.badge, 42, 257.7, { charSpace: spacing });
    doc.setCharSpace(0);
  }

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

  if (explainPro) {
    const x = 32.5, top = 803, w = page[0] - 65, h = 128;
    const first = PRO_PRICE_STEPS[0], floor = PRO_PRICE_STEPS[PRO_PRICE_STEPS.length - 1];
    doc.setDrawColor(...GOLD); doc.setLineWidth(0.8);
    doc.roundedRect(x, top, w, h, 6, 6, 'S');
    doc.setFont('helvetica', 'bold'); doc.setFontSize(11); doc.setTextColor(240, 192, 64);
    doc.text('¿CÓMO FUNCIONA LA SUSCRIPCIÓN PRO?', x + 16, top + 21);
    const special = proOffers.length === 1
      ? `${proOffers[0].name}: ${money(proOffers[0].pro)} MXN en lugar de ${money(proOffers[0].price)} MXN.`
      : `${proOffers.map(offer => `${offer.name} ${money(offer.pro)}`).join('  ·  ')} (MXN).`;
    const steps: [string, string][] = [
      ['1', 'Te suscribes al plan Pro en margeagolfacademy.com.'],
      ['2', `Obtienes tu precio especial de ${special}`],
      ['3', `La mensualidad es de ${money(first)} MXN los primeros ${PRO_BASE_MONTHS} meses y baja ${money(first - PRO_PRICE_STEPS[1])} cada ${PRO_STEP_MONTHS} meses hasta ${money(floor)} MXN.`],
    ];
    steps.forEach(([n, text], i) => {
      const y = top + 42 + i * 19;
      doc.setFillColor(240, 192, 64); doc.circle(x + 22, y - 3, 6.5, 'F');
      doc.setFont('helvetica', 'bold'); doc.setFontSize(8); doc.setTextColor(27, 58, 44);
      doc.text(n, x + 22, y - 0.2, { align: 'center' });
      doc.setFont('helvetica', 'normal'); doc.setFontSize(9.2); doc.setTextColor(...WHITE);
      const maxWidth = w - 51; // long lists shrink instead of leaving the box
      doc.setFontSize(Math.min(9.2, (9.2 * maxWidth) / doc.getTextWidth(text)));
      doc.text(text, x + 35, y);
    });
    doc.setDrawColor(...GOLD); doc.setLineWidth(0.3); doc.line(x + 16, top + 93, x + w - 16, top + 93);
    doc.setFont('helvetica', 'bold'); doc.setFontSize(8.6); doc.setTextColor(240, 192, 64);
    doc.text('También incluye:', x + 16, top + 110);
    doc.setFont('helvetica', 'normal'); doc.setTextColor(...WHITE);
    doc.text('análisis de swing cada mes  ·  Pro Zone completa  ·  acceso prioritario a horarios', x + 92, top + 110);
  }
  return doc.output('blob');
}
