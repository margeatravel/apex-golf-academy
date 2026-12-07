import { supabase } from '@/integrations/supabase/client';
import {
  isPdfFile, exceedsPdfSizeLimit, storagePathFromMediaUrl, safeFileName,
  MAX_STUDENT_PDF_SIZE_BYTES,
} from '@/lib/studentDocumentValidation';

export { isPdfFile, exceedsPdfSizeLimit, storagePathFromMediaUrl, MAX_STUDENT_PDF_SIZE_BYTES, MAX_STUDENT_PDF_SIZE_LABEL } from '@/lib/studentDocumentValidation';

/**
 * PDFs externos que el Coach sube al perfil de un alumno (ej. un plan
 * escrito, una evaluación externa) y que el alumno ve en sus reportes de
 * avances. Reusa lo que ya existe: bucket `golf-media` y tabla
 * `student_media` con file_type 'pdf' (sin migración nueva). RLS ya lo
 * cubre: el admin gestiona todo, el alumno solo ve sus propias filas.
 */

export interface StudentDocument {
  id: string;
  student_id: string;
  title: string | null;
  file_url: string;
  uploaded_at: string;
}

export async function uploadStudentPdf(args: {
  studentId: string;
  coachId: string;
  file: File;
  title?: string;
}): Promise<StudentDocument> {
  const { studentId, coachId, file } = args;
  if (!isPdfFile(file)) throw new Error('not_a_pdf');
  if (exceedsPdfSizeLimit(file)) throw new Error('pdf_too_large');
  const path = `${studentId}/documents/${Date.now()}-${Math.random().toString(36).slice(2)}-${safeFileName(file.name)}`;
  const { error: storageError } = await supabase.storage.from('golf-media').upload(path, file, {
    contentType: 'application/pdf',
  });
  if (storageError) throw storageError;
  const { data: urlData } = supabase.storage.from('golf-media').getPublicUrl(path);
  const title = (args.title || '').trim() || file.name.replace(/\.pdf$/i, '');
  const { data, error: dbError } = await supabase
    .from('student_media' as any)
    .insert({
      student_id: studentId,
      coach_id: coachId,
      lesson_id: null,
      is_general: true,
      file_url: urlData.publicUrl,
      file_type: 'pdf',
      title,
    })
    .select('id, student_id, title, file_url, uploaded_at')
    .single();
  if (dbError) {
    // No dejar el archivo huérfano en Storage si falló el registro.
    await supabase.storage.from('golf-media').remove([path]).catch(() => {});
    throw dbError;
  }
  return data as StudentDocument;
}

export async function fetchStudentDocuments(studentId: string): Promise<StudentDocument[]> {
  const { data, error } = await supabase
    .from('student_media' as any)
    .select('id, student_id, title, file_url, uploaded_at')
    .eq('student_id', studentId)
    .eq('file_type', 'pdf')
    .order('uploaded_at', { ascending: false });
  if (error) throw error;
  return (data || []) as StudentDocument[];
}

/** Descarga el PDF en el navegador del usuario. */
export async function downloadStudentDocument(doc: StudentDocument): Promise<void> {
  const res = await fetch(doc.file_url);
  if (!res.ok) throw new Error('download_failed');
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${(doc.title || 'documento').replace(/[^\w\- ]+/g, '').trim() || 'documento'}.pdf`;
  a.click();
  URL.revokeObjectURL(url);
}

/** Borra el registro y el archivo en Storage. */
export async function deleteStudentDocument(doc: StudentDocument): Promise<void> {
  const path = storagePathFromMediaUrl(doc.file_url);
  if (path) await supabase.storage.from('golf-media').remove([path]).catch(() => {});
  const { error } = await supabase.from('student_media' as any).delete().eq('id', doc.id);
  if (error) throw error;
}
