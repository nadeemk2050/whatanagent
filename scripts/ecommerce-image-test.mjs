// ============================================================================
// 🖼 PRODUCT IMAGE PIPELINE — contract test
// ============================================================================
//   node scripts/ecommerce-image-test.mjs
//
// Proves what the "add image" feature promises:
//   1. an uploaded picture is converted to WebP and fitted inside 1200x1600
//   2. a small picture is never upscaled
//   3. a corrupt upload falls back to the original instead of throwing
//   4. a non-image is detected before it reaches Shopify
// ============================================================================
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const AGENT = path.join(here, '..', 'brandspoint-agent');

// sharp is available to this repo's scripts through the root dependencies.
const sharp = (await import('sharp')).default;
const { optimiseImageBuffer, isDecodableImage, guessImageExt, TARGET, MAX_IMAGE_BYTES } =
  await import(pathToFileURL(path.join(AGENT, 'imageOptimise.mjs')).href);

const results = [];
const check = (label, cond, extra) => results.push([!!cond, label, extra]);

// 1. large image → WebP inside the target box
const large = await sharp({
  create: { width: 2400, height: 3200, channels: 3, background: { r: 200, g: 60, b: 120 } },
}).png().toBuffer();
const bigResult = await optimiseImageBuffer(large);
const bigMeta = await sharp(bigResult.buffer).metadata();

check('a large upload is optimised', bigResult.optimised === true);
check('the result is WebP', bigMeta.format === 'webp', bigMeta.format);
check('width fits the 1200 target', bigMeta.width <= TARGET.width, bigMeta.width);
check('height fits the 1600 target', bigMeta.height <= TARGET.height, bigMeta.height);
check('it is materially smaller', bigResult.buffer.length < large.length,
  { in: large.length, out: bigResult.buffer.length });

// 2. a small image must not be blown up
const small = await sharp({
  create: { width: 200, height: 200, channels: 3, background: { r: 1, g: 2, b: 3 } },
}).png().toBuffer();
const smallResult = await optimiseImageBuffer(small);
const smallMeta = await sharp(smallResult.buffer).metadata();
check('a small image is not upscaled', smallMeta.width === 200 && smallMeta.height === 200,
  { w: smallMeta.width, h: smallMeta.height });

// 3. an extreme panorama still fits inside the box
const wide = await sharp({
  create: { width: 4000, height: 500, channels: 3, background: { r: 10, g: 120, b: 200 } },
}).jpeg().toBuffer();
const wideMeta = await sharp((await optimiseImageBuffer(wide)).buffer).metadata();
check('a panorama is constrained by width', wideMeta.width <= TARGET.width && wideMeta.height <= TARGET.height,
  { w: wideMeta.width, h: wideMeta.height });

// 4. corrupt bytes fall back rather than throw
const broken = Buffer.from('this is definitely not an image');
let threw = false;
let brokenResult = null;
try {
  brokenResult = await optimiseImageBuffer(broken);
} catch (e) { threw = true; }
check('corrupt bytes do not throw', threw === false);
check('corrupt bytes come back unoptimised with a reason',
  brokenResult && brokenResult.optimised === false && !!brokenResult.reason,
  brokenResult && brokenResult.reason);

const detected = await isDecodableImage(broken);
check('a non-image is detected', detected.ok === false);

const goodPng = await isDecodableImage(small);
check('a real image is recognised', goodPng.ok === true && goodPng.format === 'png', goodPng);

// 5. the upload cap is sane and exported
check('the upload cap is 12 MB', MAX_IMAGE_BYTES === 12 * 1024 * 1024, MAX_IMAGE_BYTES);

// 6. magic-byte sniffing keeps the filename extension truthful
check('a PNG is sniffed as png', guessImageExt(small) === 'png', guessImageExt(small));
check('optimised output is sniffed as webp', guessImageExt(bigResult.buffer) === 'webp', guessImageExt(bigResult.buffer));
check('a JPEG is sniffed as jpg', guessImageExt(wide) === 'jpg', guessImageExt(wide));
check('text is not an image', guessImageExt(broken) === '', guessImageExt(broken));

let failed = 0;
console.log('');
for (const [ok, label, extra] of results) {
  if (!ok) failed++;
  console.log(`${ok ? '✅' : '❌'} ${label}${!ok && extra !== undefined ? '\n     → ' + JSON.stringify(extra) : ''}`);
}
console.log('\n' + '='.repeat(70));
console.log(`${results.length - failed}/${results.length} checks passed`);
process.exitCode = failed ? 1 : 0;
