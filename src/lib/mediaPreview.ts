/**
 * Picture that represents a video or photo: its thumbnail, or the photo itself
 * when it was uploaded without one. Null for a video without a thumbnail.
 */
export function previewSource(
  item: { thumbnail_url?: string | null; file_url?: string | null } | null | undefined,
): string | null {
  if (!item) return null;
  if (item.thumbnail_url) return item.thumbnail_url;
  const path = (item.file_url ?? '').split('?')[0];
  return /\.(png|jpe?g|webp|heic)$/i.test(path) ? item.file_url! : null;
}
