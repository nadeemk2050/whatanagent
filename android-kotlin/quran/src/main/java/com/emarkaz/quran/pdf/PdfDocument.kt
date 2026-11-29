package com.emarkaz.quran.pdf

import android.content.Context
import android.graphics.Bitmap
import android.graphics.Color
import android.graphics.pdf.PdfRenderer
import android.os.ParcelFileDescriptor
import android.util.LruCache
import com.emarkaz.quran.data.Library
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import java.io.Closeable
import java.io.File

/**
 * One bundled Juzz PDF, rendered with the platform engine.
 *
 * PdfRenderer is not thread-safe, so every render goes through [mutex]; the last
 * few rendered pages are cached so swiping back and forth does not re-rasterise.
 * Bitmaps are never recycled by hand — Compose may still be drawing them when the
 * cache evicts.
 *
 * Closing is deferred: tapping back while a page is being rasterised must not pull
 * the native renderer out from under it, so [close] only marks the document as dead
 * and the render that is in flight releases the resources when it finishes.
 */
class PdfDocument private constructor(
    private val renderer: PdfRenderer,
    private val fd: ParcelFileDescriptor
) : Closeable {

    private val mutex = Mutex()
    private val cache = LruCache<String, Bitmap>(4)
    private var closed = false
    private var released = false
    private var rendering = false

    val pageCount: Int get() = if (closed) 0 else renderer.pageCount

    /**
     * Render [index] so the whole page fits inside maxWidth x maxHeight.
     * Returns null when the document is closed, the index is out of range, or the
     * user left the reader mid-render.
     */
    suspend fun page(index: Int, maxWidth: Int, maxHeight: Int): Bitmap? {
        try {
            return mutex.withLock {
                rendering = true
                try {
                    runCatching { renderLocked(index, maxWidth, maxHeight) }.getOrNull()
                } finally {
                    rendering = false
                }
            }
        } finally {
            tryRelease()
        }
    }

    private fun renderLocked(index: Int, maxWidth: Int, maxHeight: Int): Bitmap? {
        if (closed || maxWidth <= 0 || maxHeight <= 0) return null
        if (index < 0 || index >= renderer.pageCount) return null

        val key = index.toString() + "@" + maxWidth + "x" + maxHeight
        cache.get(key)?.let { return it }

        val page = renderer.openPage(index)
        try {
            val scale = minOf(
                maxWidth.toFloat() / page.width.toFloat(),
                maxHeight.toFloat() / page.height.toFloat()
            )
            val w = (page.width * scale).toInt().coerceIn(1, maxWidth)
            val h = (page.height * scale).toInt().coerceIn(1, maxHeight)
            val bitmap = Bitmap.createBitmap(w, h, Bitmap.Config.ARGB_8888)
            bitmap.eraseColor(Color.WHITE)
            page.render(bitmap, null, null, PdfRenderer.Page.RENDER_MODE_FOR_DISPLAY)
            cache.put(key, bitmap)
            return bitmap
        } finally {
            runCatching { page.close() }
        }
    }

    override fun close() {
        closed = true
        tryRelease()
    }

    /** Only the coroutine that holds (or just released) [mutex] may free the PDF. */
    private fun tryRelease() {
        if (!closed || released || rendering) return
        released = true
        runCatching { renderer.close() }
        runCatching { fd.close() }
        cache.evictAll()
    }

    companion object {

        /**
         * PdfRenderer needs a real file, seekable from offset 0: an asset inside the
         * APK is not that (it has a zip offset), so each Juzz is copied once into the
         * cache directory. Android may clear that folder; the next open copies again.
         */
        suspend fun open(context: Context, juzz: Int): PdfDocument = withContext(Dispatchers.IO) {
            val asset = Library.assetPath(juzz)
            val dir = File(context.cacheDir, "quran").apply { mkdirs() }
            val file = File(dir, "juzz-" + juzz.toString().padStart(2, '0') + ".pdf")
            if (!file.exists() || file.length() < 1024L) {
                val tmp = File(dir, file.name + ".tmp")
                context.assets.open(asset).use { input ->
                    tmp.outputStream().use { out -> input.copyTo(out) }
                }
                if (!tmp.renameTo(file)) {
                    tmp.copyTo(file, overwrite = true)
                    tmp.delete()
                }
            }
            val fd = ParcelFileDescriptor.open(file, ParcelFileDescriptor.MODE_READ_ONLY)
            try {
                PdfDocument(PdfRenderer(fd), fd)
            } catch (t: Throwable) {
                runCatching { fd.close() }
                throw t
            }
        }
    }
}
