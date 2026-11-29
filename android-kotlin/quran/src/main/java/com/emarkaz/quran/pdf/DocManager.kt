package com.emarkaz.quran.pdf

import android.content.Context
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext

/**
 * Keeps a couple of Juzz open at a time. Sliding from the end of one Juzz into the
 * next needs the neighbour already open, but holding all 29 renderers would waste
 * memory, so the least recently used one is closed.
 */
class DocManager(private val context: Context) {

    private val mutex = Mutex()
    private val open = LinkedHashMap<Int, PdfDocument>(8, 0.75f, true)
    private val keep = 3

    suspend fun get(juzz: Int): PdfDocument? {
        mutex.withLock {
            open[juzz]?.let { return it }
        }
        return mutex.withLock {
            open[juzz]?.let { return@withLock it }
            val doc = withContext(Dispatchers.IO) {
                runCatching { PdfDocument.open(context, juzz) }.getOrNull()
            } ?: return@withLock null

            open[juzz] = doc
            while (open.size > keep) {
                val eldest = open.entries.first()
                open.remove(eldest.key)
                eldest.value.close()
            }
            doc
        }
    }

    fun closeAll() {
        open.values.forEach { it.close() }
        open.clear()
    }
}
