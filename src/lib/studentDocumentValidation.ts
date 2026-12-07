/**
 * Validaciones puras para los PDFs externos del alumno (sin imports de
 * Supabase, para que se puedan probar en Node).
 */

/** Límite razonable para un PDF subido por el Coach. */
export const MAX_STUDENT_PDF_SIZE_BYTES = 10 * 1024 * 1024;
export const MAX_STUDENT_PDF_SIZE_LABEL = '10 MB';

export function isPdfFile(file: { type?: string; name?: string } | null | undefined): boolean {
  if (!file) return false;
  if ((file.type || '').toLowerCase() === 'application/pdf') return true;
  return (file.name || '').toLowerCase().endsWith('.pdf');
}

export function exceedsPdfSizeLimit(file: { size?: number } | null | undefined): boolean {
  return (file?.size ?? 0) > MAX_STUDENT_PDF_SIZE_BYTES;
}

/** Ruta en el bucket desde la URL pública guardada en student_media.file_url. */
export function storagePathFromMediaUrl(fileUrl: string | null | undefined): string | null {
  if (!fileUrl) return null;
  const m = fileUrl.match(/\/golf-media\/(.+)$/);
  if (!m) return null;
  return decodeURIComponent(m[1].split('?')[0]);
}

export function safeFileName(name: string): string {
  return name.replace(/[^a-zA-Z0-9._-]+/g, '_').slice(0, 80) || 'documento.pdf';
}
