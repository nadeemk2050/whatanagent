package com.whatanagent.myprocloud.util

import android.graphics.Bitmap
import android.graphics.BitmapFactory
import com.whatanagent.myprocloud.data.LocalDeviceFile
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.io.File
import kotlin.math.abs
import kotlin.math.max
import kotlin.math.min

/**
 * Fast on-device visual similarity engine ("Find Images Like This").
 * Computes a compact perceptual dHash (64-bit) + color/brightness/saturation
 * signature + aspect ratio + document/screenshot heuristic.
 * Works offline on hundreds/thousands of images with zero API cost.
 */
object ImageSimilarity {

    data class Fingerprint(
        val dHash: Long,
        val avgR: Float,
        val avgG: Float,
        val avgB: Float,
        val brightness: Float,
        val saturation: Float,
        val whiteRatio: Float,
        val aspect: Float,
        val fileNamePrefix: String,
        val isScreenshotHint: Boolean
    )

    data class SimilarMatch(
        val file: LocalDeviceFile,
        val scorePercent: Int
    )

    private val cache = mutableMapOf<String, Fingerprint>()

    fun clearCache() {
        cache.clear()
    }

    private fun computeFingerprint(file: File): Fingerprint? {
        if (!file.exists() || !file.isFile || file.length() <= 0) return null
        val key = "${file.absolutePath}|${file.length()}|${file.lastModified()}"
        cache[key]?.let { return it }

        return try {
            val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
            BitmapFactory.decodeFile(file.absolutePath, bounds)
            val origW = bounds.outWidth
            val origH = bounds.outHeight
            if (origW <= 0 || origH <= 0) return null
            var sample = 1
            while (max(origW, origH) / sample > 128) sample *= 2

            val decoded = BitmapFactory.decodeFile(
                file.absolutePath,
                BitmapFactory.Options().apply {
                    inSampleSize = sample
                    inPreferredConfig = Bitmap.Config.ARGB_8888
                }
            ) ?: return null

            // 1. 9x8 grayscale dHash (64-bit perceptual difference hash)
            val small = Bitmap.createScaledBitmap(decoded, 9, 8, true)
            var hash = 0L
            var bit = 0
            for (y in 0 until 8) {
                for (x in 0 until 8) {
                    val p1 = small.getPixel(x, y)
                    val p2 = small.getPixel(x + 1, y)
                    val l1 = luminance(p1)
                    val l2 = luminance(p2)
                    if (l1 > l2) hash = hash or (1L shl bit)
                    bit++
                }
            }
            if (small != decoded) small.recycle()

            // 2. Color / brightness / saturation / white-page ratio (16x16 grid)
            val grid = Bitmap.createScaledBitmap(decoded, 16, 16, true)
            var sumR = 0f
            var sumG = 0f
            var sumB = 0f
            var sumBright = 0f
            var sumSat = 0f
            var whiteCount = 0
            val total = 256
            for (y in 0 until 16) {
                for (x in 0 until 16) {
                    val px = grid.getPixel(x, y)
                    val r = ((px shr 16) and 0xFF) / 255f
                    val g = ((px shr 8) and 0xFF) / 255f
                    val b = (px and 0xFF) / 255f
                    sumR += r
                    sumG += g
                    sumB += b
                    val mx = max(r, max(g, b))
                    val mn = min(r, min(g, b))
                    val sat = if (mx > 0.001f) (mx - mn) / mx else 0f
                    sumBright += mx
                    sumSat += sat
                    if (r > 0.84f && g > 0.84f && b > 0.84f) whiteCount++
                }
            }
            if (grid != decoded) grid.recycle()
            decoded.recycle()

            val lowerName = file.name.lowercase()
            val prefix = lowerName.takeWhile { it.isLetter() }.take(8)
            val fp = Fingerprint(
                dHash = hash,
                avgR = sumR / total,
                avgG = sumG / total,
                avgB = sumB / total,
                brightness = sumBright / total,
                saturation = sumSat / total,
                whiteRatio = whiteCount.toFloat() / total.toFloat(),
                aspect = origW.toFloat() / origH.toFloat(),
                fileNamePrefix = prefix,
                isScreenshotHint = lowerName.contains("screen") || lowerName.contains("shot")
            )
            cache[key] = fp
            fp
        } catch (_: Exception) {
            null
        }
    }

    private fun luminance(px: Int): Int {
        val r = (px shr 16) and 0xFF
        val g = (px shr 8) and 0xFF
        val b = px and 0xFF
        return (r * 299 + g * 587 + b * 114) / 1000
    }

    private fun hammingDistance(a: Long, b: Long): Int {
        return java.lang.Long.bitCount(a xor b)
    }

    private fun similarityScore(a: Fingerprint, b: Fingerprint): Int {
        // Perceptual structure similarity (0..1)
        val dist = hammingDistance(a.dHash, b.dHash)
        val structSim = (1f - (dist.toFloat() / 64f)).coerceIn(0f, 1f)

        // Color & tone similarity (0..1)
        val colorDist = (abs(a.avgR - b.avgR) + abs(a.avgG - b.avgG) + abs(a.avgB - b.avgB)) / 3f
        val colorSim = (1f - colorDist * 2.2f).coerceIn(0f, 1f)

        // Brightness + Saturation + Document white-ratio similarity
        val brightSim = (1f - abs(a.brightness - b.brightness) * 1.8f).coerceIn(0f, 1f)
        val satSim = (1f - abs(a.saturation - b.saturation) * 1.8f).coerceIn(0f, 1f)
        val whiteSim = (1f - abs(a.whiteRatio - b.whiteRatio) * 1.5f).coerceIn(0f, 1f)

        // Aspect ratio similarity (screenshots vs landscape photos)
        val maxAsp = max(a.aspect, b.aspect).coerceAtLeast(0.01f)
        val minAsp = min(a.aspect, b.aspect).coerceAtLeast(0.01f)
        val aspectSim = (minAsp / maxAsp).coerceIn(0f, 1f)

        var score = (
            structSim * 0.40f +
                colorSim * 0.22f +
                brightSim * 0.10f +
                satSim * 0.08f +
                whiteSim * 0.10f +
                aspectSim * 0.10f
            )

        // Strong boost for near-identical burst/duplicate images
        if (dist <= 6) score = max(score, 0.94f)
        else if (dist <= 12) score = max(score, 0.82f)

        // Bonus for both being screenshots or both being white-background docs/receipts
        if (a.isScreenshotHint && b.isScreenshotHint) score = (score + 0.08f).coerceAtMost(1f)
        if (a.whiteRatio > 0.55f && b.whiteRatio > 0.55f) score = (score + 0.06f).coerceAtMost(1f)
        if (a.fileNamePrefix.length >= 4 && a.fileNamePrefix == b.fileNamePrefix) {
            score = (score + 0.04f).coerceAtMost(1f)
        }

        return (score * 100f).toInt().coerceIn(0, 100)
    }

    /**
     * Find all images in [candidates] visually similar to any image in [seeds].
     * Always includes the seeds themselves at 100%, sorted by highest similarity first.
     */
    suspend fun findSimilarImages(
        seeds: List<LocalDeviceFile>,
        candidates: List<LocalDeviceFile>,
        minScorePercent: Int = 65,
        onProgress: ((Int, Int) -> Unit)? = null
    ): List<SimilarMatch> = withContext(Dispatchers.IO) {
        val seedIds = seeds.map { it.id }.toSet()
        val seedFps = seeds.mapNotNull { computeFingerprint(it.file) }
        if (seedFps.isEmpty()) return@withContext emptyList()

        val imageCandidates = candidates.filter {
            it.category == "image" || it.mime.startsWith("image/")
        }
        val matches = mutableListOf<SimilarMatch>()
        val total = imageCandidates.size

        imageCandidates.forEachIndexed { idx, cand ->
            if (idx % 12 == 0) onProgress?.invoke(idx + 1, total)
            if (cand.id in seedIds) {
                matches.add(SimilarMatch(cand, 100))
                return@forEachIndexed
            }
            val fp = computeFingerprint(cand.file) ?: return@forEachIndexed
            val best = seedFps.maxOfOrNull { similarityScore(it, fp) } ?: 0
            if (best >= minScorePercent) {
                matches.add(SimilarMatch(cand, best))
            }
        }

        matches.sortedByDescending { it.scorePercent }
    }
}
