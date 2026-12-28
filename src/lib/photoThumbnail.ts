import { supabase } from '@/integrations/supabase/client';
import { extractLessonVideoPath } from '@/lib/lessonVideoSign';
import { drawThumbnail } from '@/lib/videoThumbnail';

const handled = new Set<string>();
let queue: Promise<void> = Promise.resolve();

/** Saves a small preview for a photo that has none. One at a time, best effort. */
export function savePhotoThumbnail(photo: { id: string; student_id: string; file_url: string }, img: HTMLImageElement) {
  if (handled.has(photo.id) || !photo.student_id) return;
  handled.add(photo.id);
  queue = queue.then(async () => {
    try {
      const blob = await drawThumbnail(img, img.naturalWidth, img.naturalHeight);
      if (!blob) return;
      const bucket = extractLessonVideoPath(photo.file_url) ? 'lesson-videos' : 'golf-media';
      const path = `${photo.student_id}/thumbs/${Date.now()}-${Math.random().toString(36).slice(2)}-thumb.jpg`;
      const { error } = await supabase.storage.from(bucket)
        .upload(path, blob, { contentType: 'image/jpeg', cacheControl: '31536000' });
      if (error) throw error;
      const { data } = supabase.storage.from(bucket).getPublicUrl(path);
      const { error: updateError } = await supabase.from('videos')
        .update({ thumbnail_url: data.publicUrl })
        .eq('id', photo.id)
        .is('thumbnail_url', null);
      if (updateError) throw updateError;
    } catch (e) {
      console.warn('Photo thumbnail not saved:', e);
    }
  });
}
