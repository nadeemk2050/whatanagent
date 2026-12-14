// ============================================================================
// 🖼 IMAGE OPTIMISATION before upload
// ============================================================================
// Product galleries are the heaviest part of a storefront, and Google Shopping
// penalises slow ones. Every image added through the agent is therefore normalised
// to the same target the cosmetics mirror already uses:
//
//   WebP quality 82, fitted inside 1200 x 1600, EXIF rotation applied,
//   never upscaled, metadata stripped.
//
// sharp is optional. It ships with the agent, but if the native binary is missing
// on a host the upload must still succeed, so the caller gets the original bytes
// back with `optimised: false` rather than an exception.
// ============================================================================

export const MAX_IMAGE_BYTES = 12 * 1024 * 1024;
export const TARGET = { width: 1200, height: 1600, quality: 82 };
export const COLLECTION_TARGET = { width: 2000, height: 2000, quality: 90 };

/**
 * @param {Buffer} buffer  original bytes
 * @returns {Promise<{buffer: Buffer, optimised: boolean, reason?: string}>}
 */
export async function optimiseImageBuffer(buffer) {
  if (!Buffer.isBuffer(buffer) || !buffer.length) {
    throw new Error('optimiseImageBuffer needs a non-empty Buffer');
  }
  let sharp;
  try {
    ({ default: sharp } = await import('sharp'));
  } catch (e) {
    return { buffer, optimised: false, reason: 'sharp is not installed' };
  }
  try {
    const out = await sharp(buffer)
      .rotate()                                   // phone photos carry EXIF orientation
      .resize({
        width: TARGET.width,
        height: TARGET.height,
        fit: 'inside',
        withoutEnlargement: true,                 // never blur a small image upwards
      })
      .webp({ quality: TARGET.quality })
      .toBuffer();
    return { buffer: out, optimised: true };
  } catch (e) {
    // An unreadable or unsupported file falls back to the original so the user still
    // gets their image; Shopify will reject anything that is not really an image.
    return { buffer, optimised: false, reason: e.message };
  }
}

/**
 * Collection banners/thumbnails are shown larger than product cards, so they keep more
 * resolution and a higher WebP quality than the product gallery target while still
 * stripping metadata and applying EXIF rotation. The original bytes are returned when
 * sharp is unavailable or cannot decode the file.
 * @param {Buffer} buffer  original bytes
 * @returns {Promise<{buffer: Buffer, optimised: boolean, reason?: string}>}
 */
export async function optimiseCollectionImageBuffer(buffer) {
  if (!Buffer.isBuffer(buffer) || !buffer.length) {
    throw new Error('optimiseCollectionImageBuffer needs a non-empty Buffer');
  }
  let sharp;
  try {
    ({ default: sharp } = await import('sharp'));
  } catch (e) {
    return { buffer, optimised: false, reason: 'sharp is not installed' };
  }
  try {
    const out = await sharp(buffer)
      .rotate()
      .resize({
        width: COLLECTION_TARGET.width,
        height: COLLECTION_TARGET.height,
        fit: 'inside',
        withoutEnlargement: true,
      })
      .webp({ quality: COLLECTION_TARGET.quality, effort: 4, smartSubsample: true })
      .toBuffer();
    return { buffer: out, optimised: true };
  } catch (e) {
    return { buffer, optimised: false, reason: e.message };
  }
}

/** True when the bytes really are an image sharp can decode. */
export async function isDecodableImage(buffer) {
  try {
    const { default: sharp } = await import('sharp');
    const meta = await sharp(buffer).metadata();
    return { ok: !!meta.format, format: meta.format || '', width: meta.width || 0, height: meta.height || 0 };
  } catch (e) {
    return { ok: false, format: '', width: 0, height: 0, error: e.message };
  }
}

/**
 * Magic-byte sniff so the uploaded filename always carries the real extension,
 * including when optimisation was skipped and the original bytes pass through.
 * @returns {'webp'|'png'|'jpg'|'gif'|'avif'|''}
 */
export function guessImageExt(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 12) return '';
  const b = buffer;
  if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return 'png';
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'jpg';
  if (b.toString('ascii', 0, 4) === 'RIFF' && b.toString('ascii', 8, 12) === 'WEBP') return 'webp';
  if (b.toString('ascii', 0, 3) === 'GIF') return 'gif';
  if (b.toString('ascii', 4, 8) === 'ftyp' && /avi[fs]/.test(b.toString('ascii', 8, 12))) return 'avif';
  return '';
}
