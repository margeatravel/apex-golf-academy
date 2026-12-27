import jsPDF from 'jspdf';
import { loadPoppins } from './clientPlansPdf';

export interface LessonPricingPdfData {
  individual_price: number;
  pro_individual_price: number;
  packages: { lessons: number; price: number; pro_price: number }[];
  additional_products?: { name: string; price: number; description?: string; all_tiers?: boolean }[];
}

type RGB = [number, number, number];
type Fonts = Awaited<ReturnType<typeof loadPoppins>>;

// Same look as the client plans PDF.
const BACKGROUND: RGB = [34, 74, 56];
const BACKGROUND_TOP: RGB = [52, 102, 78];
const GLASS: RGB = [255, 255, 255];
const EDGE: RGB = [170, 205, 182];
const REFLECTION: RGB = [225, 242, 230];
const GOLD: RGB = [240, 192, 64];
const IVORY: RGB = [248, 246, 240];
const MUTED: RGB = [196, 214, 202];

const money = (pesos: number) => `$${Math.round(pesos).toLocaleString('en-US')}`;
const VIDEO_BENEFITS = [
  'Desglose detallado del swing por tu Coach',
  'Áreas clave de mejora y ejercicios personalizados',
  'Entrega en 1 día hábil',
];

/** Customer price sheet built only from the saved prices it receives. */
export async function createLessonPricingPdf(pricing: LessonPricingPdfData): Promise<Blob> {
  let fonts: Fonts | null = null;
  try { fonts = await loadPoppins(); } catch { /* Helvetica keeps the download working offline. */ }
  return renderLessonPricingPdf(pricing, fonts).output('blob');
}

export function renderLessonPricingPdf(pricing: LessonPricingPdfData, fonts: Fonts | null): jsPDF {
  const doc = new jsPDF({ unit: 'pt', format: 'a4' });
  if (fonts) {
    (['normal', 'bold'] as const).forEach(style => {
      doc.addFileToVFS(fonts[style].name, fonts[style].data);
      doc.addFont(fonts[style].name, 'poppins', style);
    });
  }
  const family = fonts ? 'poppins' : 'helvetica';
  const width = doc.internal.pageSize.getWidth();
  const height = doc.internal.pageSize.getHeight();
  const margin = 32;
  const inner = width - margin * 2;
  const proX = width - margin - 18;
  const regularX = width - margin - 160;
  let y = 0;

  const opacity = (value: number) => doc.setGState(doc.GState({ opacity: value }));
  const text = (value: string | string[], x: number, top: number, size: number, color: RGB, bold = false, align: 'left' | 'right' = 'left') => {
    doc.setFont(family, bold ? 'bold' : 'normal');
    doc.setFontSize(size);
    doc.setTextColor(...color);
    doc.text(value, x, top, { align });
  };

  const startPage = () => {
    doc.setFillColor(...BACKGROUND); doc.rect(0, 0, width, height, 'F');
    for (let band = 0; band < 24; band++) {
      opacity(0.05);
      doc.setFillColor(...BACKGROUND_TOP); doc.rect(0, 0, width, height * (1 - band / 24), 'F');
    }
    opacity(0.08);
    doc.setFillColor(...GOLD); doc.circle(width - 60, 70, 140, 'F');
    doc.setFillColor(...REFLECTION); doc.circle(40, height - 80, 180, 'F');
    opacity(1);
    text('MARGEA', margin, 48, 27, GOLD, true);
    text('GOLF ACADEMY', margin + 132, 47, 8, MUTED);
    text('Clases y paquetes · precios', margin, 82, 18, IVORY);
    doc.setDrawColor(...EDGE); doc.setLineWidth(0.5); doc.line(margin, 96, width - margin, 96);
    text('margeagolfacademy.com', margin, height - 22, 8, MUTED);
    text('Puerto Cancún', width - margin, height - 22, 8, MUTED, false, 'right');
    y = 122;
  };
  const ensureSpace = (needed: number) => {
    if (y + needed > height - 42) { doc.addPage(); startPage(); }
  };
  const card = (h: number) => {
    opacity(0.14);
    doc.setFillColor(...GLASS); doc.roundedRect(margin, y, inner, h, 10, 10, 'F');
    opacity(0.6);
    doc.setDrawColor(...EDGE); doc.setLineWidth(0.6); doc.roundedRect(margin, y, inner, h, 10, 10, 'S');
    opacity(1);
    doc.setDrawColor(...GOLD); doc.setLineWidth(2.4); doc.line(margin + 14, y + 1.5, margin + 52, y + 1.5);
  };
  const heading = (label: string, nextCard: number) => {
    ensureSpace(nextCard + 10);
    text(label, margin, y, 9, IVORY, true);
  };
  const priceRow = (title: string, detail: string, saving: string | null, regular: number, pro: number, lessons: number) => {
    const h = saving ? 86 : 72;
    ensureSpace(h);
    card(h);
    text(title, margin + 18, y + 34, 17, IVORY, true);
    text(detail, margin + 18, y + 52, 9.5, MUTED);
    if (saving) text(saving, margin + 18, y + 67, 9.5, GOLD, true);
    const unit = (price: number) => (lessons > 1 ? `${money(price / lessons)} por clase` : 'MXN');
    text(money(regular), regularX, y + 36, 19, IVORY, true, 'right');
    text(unit(regular), regularX, y + 52, 9, MUTED, false, 'right');
    text(pro > 0 ? money(pro) : '—', proX, y + 36, 19, GOLD, true, 'right');
    if (pro > 0) text(unit(pro), proX, y + 52, 9, MUTED, false, 'right');
    y += h + 12;
  };

  startPage();
  heading('CLASE INDIVIDUAL', 72);
  text('PRECIO REGULAR', regularX, y, 8, MUTED, true, 'right');
  text('CON PLAN PRO', proX, y, 8, GOLD, true, 'right');
  y += 10;
  priceRow('1 clase', 'Sesión presencial de 60 minutos', null, pricing.individual_price, pricing.pro_individual_price, 1);

  const packages = (pricing.packages ?? []).filter(pkg => pkg.lessons > 0 && pkg.price > 0);
  if (packages.length) {
    y += 14;
    heading('PAQUETES DE CLASES', 86);
    y += 10;
    packages.forEach(pkg => {
      const saving = pricing.individual_price * pkg.lessons - pkg.price;
      priceRow(`${pkg.lessons} ${pkg.lessons === 1 ? 'clase' : 'clases'}`, '60 minutos por clase',
        saving > 0 ? `Ahorra ${money(saving)} vs. clase individual` : null, pkg.price, pkg.pro_price, pkg.lessons);
    });
  }

  const products = (pricing.additional_products ?? []).filter(product => product.name && product.price > 0);
  if (products.length) {
    y += 14;
    heading('SERVICIOS ADICIONALES', 112);
    y += 10;
    products.forEach(product => {
      const isVideo = /^video analysis$/i.test(product.name.trim());
      doc.setFont(family, 'normal'); doc.setFontSize(9.5);
      const lines: string[] = isVideo ? VIDEO_BENEFITS
        : product.description ? doc.splitTextToSize(product.description, inner - 200) : [];
      const h = Math.max(72, 64 + lines.length * 16);
      ensureSpace(h);
      card(h);
      text(isVideo ? 'Análisis de video' : product.name, margin + 18, y + 34, 17, IVORY, true);
      text(money(product.price), proX, y + 36, 19, IVORY, true, 'right');
      text(product.all_tiers ? 'MXN · todos los planes' : 'MXN', proX, y + 52, 9, MUTED, false, 'right');
      lines.forEach((line, index) => {
        const lineY = y + 58 + index * 16;
        if (isVideo) { doc.setFillColor(...GOLD); doc.circle(margin + 21, lineY - 3, 1.5, 'F'); }
        text(line, margin + (isVideo ? 30 : 18), lineY, 9.5, IVORY);
      });
      y += h + 12;
    });
  }

  ensureSpace(20);
  text('Precios en pesos mexicanos (MXN). El precio Pro aplica a miembros con plan Pro activo.', margin, y + 12, 8.5, MUTED);
  return doc;
}
