import { describe, it, expect } from 'vitest';
import {
  isPdfFile,
  exceedsPdfSizeLimit,
  storagePathFromMediaUrl,
  MAX_STUDENT_PDF_SIZE_BYTES,
} from '@/lib/studentDocumentValidation';

describe('isPdfFile', () => {
  it('accepts PDFs by mime type or extension', () => {
    expect(isPdfFile({ type: 'application/pdf', name: 'plan.pdf' })).toBe(true);
    expect(isPdfFile({ type: '', name: 'PLAN.PDF' })).toBe(true);
  });
  it('rejects images, videos and anything else', () => {
    expect(isPdfFile({ type: 'image/png', name: 'foto.png' })).toBe(false);
    expect(isPdfFile({ type: 'video/mp4', name: 'swing.mp4' })).toBe(false);
    expect(isPdfFile({ type: 'application/pdf', name: 'foto.png' })).toBe(true); // mime manda
    expect(isPdfFile(null)).toBe(false);
  });
});

describe('exceedsPdfSizeLimit', () => {
  it('10 MB is the limit', () => {
    expect(MAX_STUDENT_PDF_SIZE_BYTES).toBe(10 * 1024 * 1024);
    expect(exceedsPdfSizeLimit({ size: 10 * 1024 * 1024 })).toBe(false);
    expect(exceedsPdfSizeLimit({ size: 10 * 1024 * 1024 + 1 })).toBe(true);
  });
});

describe('storagePathFromMediaUrl', () => {
  it('extracts the bucket path from the stored public URL', () => {
    expect(
      storagePathFromMediaUrl(
        'https://xyz.supabase.co/storage/v1/object/public/golf-media/abc-123/documents/1700000000000-x-plan.pdf',
      ),
    ).toBe('abc-123/documents/1700000000000-x-plan.pdf');
    expect(storagePathFromMediaUrl('https://example.com/other/file.pdf')).toBeNull();
    expect(storagePathFromMediaUrl(null)).toBeNull();
  });
});
