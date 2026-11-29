package com.emarkaz.quran.data

/** One readable Juzz and how many pages it has. */
data class Segment(val juzz: Int, val count: Int)

/**
 * Maps the whole mushaf onto one continuous page number, so the last page of
 * پارہ 3 slides straight into the first page of پارہ 4 with no gap — the reader
 * never has to go back to the shelf.
 */
object QuranIndex {

    fun build(counts: Map<Int, Int>, order: List<Juzz>): List<Segment> =
        order.mapNotNull { j ->
            val count = counts[j.number]
            if (count != null && count > 0) Segment(j.number, count) else null
        }

    fun total(segments: List<Segment>): Int = segments.sumOf { it.count }

    /** global page -> (juzz number, zero-based page inside that Juzz). */
    fun locate(segments: List<Segment>, global: Int): Pair<Int, Int> {
        if (segments.isEmpty()) return 0 to 0
        var rest = global.coerceAtLeast(0)
        for (s in segments) {
            if (rest < s.count) return s.juzz to rest
            rest -= s.count
        }
        val last = segments.last()
        return last.juzz to (last.count - 1)
    }

    /** (juzz, page) -> global page. Unknown Juzz falls back to the first page. */
    fun globalOf(segments: List<Segment>, juzz: Int, page: Int): Int {
        var offset = 0
        for (s in segments) {
            if (s.juzz == juzz) return offset + page.coerceIn(0, s.count - 1)
            offset += s.count
        }
        return 0
    }

    fun countOf(segments: List<Segment>, juzz: Int): Int =
        segments.firstOrNull { it.juzz == juzz }?.count ?: 0

    // ---- page counts are cached on disk so later launches start instantly ----

    fun encodeCounts(counts: Map<Int, Int>): String =
        counts.entries.sortedBy { it.key }.joinToString(",") { it.key.toString() + ":" + it.value }

    fun decodeCounts(raw: String?): Map<Int, Int> {
        if (raw.isNullOrBlank()) return emptyMap()
        return raw.split(',')
            .mapNotNull { part ->
                val at = part.indexOf(':')
                if (at <= 0) return@mapNotNull null
                val juzz = part.substring(0, at).toIntOrNull() ?: return@mapNotNull null
                val count = part.substring(at + 1).toIntOrNull() ?: return@mapNotNull null
                if (juzz !in 1..30 || count <= 0) null else juzz to count
            }
            .toMap()
    }
}
