package com.emarkaz.quran.data

object SurahIndex {

    fun byNumber(n: Int): Surah? = SURAHS.firstOrNull { it.n == n }

    fun isAvailable(surah: Surah): Boolean = surah.juzz != null && surah.page != null

    /** Matches the Arabic name or the Latin transliteration (case-insensitive). */
    fun search(query: String): List<Surah> {
        val q = query.trim()
        if (q.isEmpty()) return SURAHS
        val lower = q.lowercase()
        return SURAHS.filter { it.ar.contains(q) || it.en.lowercase().contains(lower) }
    }

    /**
     * Where to open for "Surah + Ayah".
     *
     * The PDFs have no ayah index (their numbers are not in the text layer), so the
     * page is estimated inside the Surah's own page span. It always lands in the
     * right Surah; the caller shows it as an approximation.
     */
    fun estimateAyah(segments: List<Segment>, surah: Surah, ayah: Int): Pair<Int, Int>? {
        val juzz = surah.juzz ?: return null
        val page = surah.page ?: return null
        val start = QuranIndex.globalOf(segments, juzz, page)

        val next = SURAHS.firstOrNull {
            it.n == surah.n + 1 && it.juzz != null && it.page != null
        }
        val end = when {
            next == null -> QuranIndex.total(segments) - 1
            // A missing Juzz between them would stretch the span over pages we do
            // not have, so stay inside this Surah's own Juzz instead.
            next.n != surah.n + 1 -> start + (QuranIndex.countOf(segments, juzz) - page - 1)
            else -> QuranIndex.globalOf(segments, next.juzz!!, next.page!!)
        }

        val span = (end - start).coerceAtLeast(0)
        val frac = ((ayah - 1).coerceAtLeast(0).toFloat() / surah.ayahs.coerceAtLeast(1).toFloat())
            .coerceIn(0f, 1f)
        return QuranIndex.locate(segments, start + (span * frac).toInt())
    }
}
