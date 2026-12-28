import { useAuth } from '@/contexts/AuthContext';
import { useSignedMediaUrl } from '@/hooks/useSignedMediaUrl';
import { savePhotoThumbnail } from '@/lib/photoThumbnail';

interface PhotoThumbProps {
  photo: { id: string; student_id: string; title?: string | null; file_url: string; thumbnail_url?: string | null };
  className?: string;
}

/**
 * Preview of a photo stored in `videos`. Older photos have no thumbnail: the
 * original is shown and a small version is saved, so next time it loads fast.
 */
export function PhotoThumb({ photo, className }: PhotoThumbProps) {
  const { role } = useAuth();
  const url = useSignedMediaUrl(photo.thumbnail_url || photo.file_url);
  if (!url) return null;
  return (
    <img
      src={url}
      alt={photo.title ?? ''}
      className={className}
      loading="lazy"
      decoding="async"
      crossOrigin="anonymous"
      onLoad={(e) => {
        if (!photo.thumbnail_url && role === 'admin') savePhotoThumbnail(photo, e.currentTarget);
      }}
    />
  );
}
