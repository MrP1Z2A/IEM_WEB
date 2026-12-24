// =============================================================================
// Shrinks photos in the browser before they are uploaded, to save storage.
//
// - Resized so the longest side is at most `maxSide` pixels (per bucket below).
// - Saved as WebP (about a third smaller than JPEG at the same look); browsers
//   that cannot make WebP get JPEG (photos) or a resized PNG (transparent images).
// - Left alone: small files, non-photos (PDF, Word, video), GIFs (may be
//   animated), SVGs, and anything that would not get smaller.
// - If anything goes wrong, the original file is uploaded unchanged.
// =============================================================================

export interface ShrinkRule {
  maxSide: number;
  quality: number;
}

const DEFAULT_RULE: ShrinkRule = { maxSide: 1600, quality: 0.72 };

/** How small each bucket's photos may get. Faces are shown small; receipts must stay readable. */
const BUCKET_RULES: Record<string, ShrinkRule> = {
  student_profile: { maxSide: 512, quality: 0.72 },
  profiles: { maxSide: 512, quality: 0.72 },
  course_profile: { maxSide: 1024, quality: 0.72 },
  class_image: { maxSide: 1024, quality: 0.72 },
  payment_receipts: { maxSide: 1600, quality: 0.8 },
  class_timetable: { maxSide: 2000, quality: 0.8 },
  // payment QR codes must scan perfectly: never touched
  school_payment_qrs: { maxSide: 0, quality: 1 },
};

export const shrinkRuleFor = (bucket: string): ShrinkRule => BUCKET_RULES[bucket] ?? DEFAULT_RULE;

/** Files smaller than this are already small enough. */
const MIN_BYTES = 60 * 1024;
const SHRINKABLE = /^image\/(jpe?g|png|webp|bmp)$/i;

const canvasToBlob = (canvas: HTMLCanvasElement, type: string, quality: number) =>
  new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, type, quality));

const decode = async (file: Blob): Promise<{ img: CanvasImageSource; width: number; height: number; close: () => void }> => {
  if (typeof createImageBitmap === 'function') {
    // 'from-image' keeps phone photos the right way up
    const bmp = await createImageBitmap(file, { imageOrientation: 'from-image' } as ImageBitmapOptions);
    return { img: bmp, width: bmp.width, height: bmp.height, close: () => bmp.close() };
  }
  const url = URL.createObjectURL(file);
  const img = new Image();
  img.src = url;
  try {
    await img.decode();
  } catch (e) {
    URL.revokeObjectURL(url);
    throw e;
  }
  return { img, width: img.naturalWidth, height: img.naturalHeight, close: () => URL.revokeObjectURL(url) };
};

const renamed = (name: string, ext: string) => (name.includes('.') ? name.replace(/\.[^.]+$/, `.${ext}`) : `${name}.${ext}`);

/** Returns a smaller copy of a photo, or the same file when it cannot be made smaller. */
export async function shrinkImage<T extends Blob>(file: T, rule: ShrinkRule = DEFAULT_RULE): Promise<T | File> {
  try {
    if (typeof document === 'undefined' || !(file instanceof Blob)) return file;
    if (rule.maxSide <= 0 || !SHRINKABLE.test(file.type) || file.size < MIN_BYTES) return file;

    const src = await decode(file);
    const scale = Math.min(1, rule.maxSide / Math.max(src.width, src.height));
    const width = Math.max(1, Math.round(src.width * scale));
    const height = Math.max(1, Math.round(src.height * scale));
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) { src.close(); return file; }
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(src.img, 0, 0, width, height);
    src.close();

    let out = await canvasToBlob(canvas, 'image/webp', rule.quality);
    if (!out || out.type !== 'image/webp') {
      // no WebP here: JPEG for photos, PNG (resized only) for images that may be transparent
      out = /png|webp/i.test(file.type)
        ? await canvasToBlob(canvas, 'image/png', 1)
        : await canvasToBlob(canvas, 'image/jpeg', rule.quality);
    }
    if (!out || out.size >= file.size) return file;

    const ext = out.type === 'image/webp' ? 'webp' : out.type === 'image/png' ? 'png' : 'jpg';
    const name = file instanceof File ? file.name : 'image';
    return new File([out], renamed(name, ext), { type: out.type, lastModified: Date.now() });
  } catch {
    return file;
  }
}
