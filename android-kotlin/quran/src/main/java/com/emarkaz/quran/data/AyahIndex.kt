package com.emarkaz.quran.data

import android.content.Context
import org.json.JSONObject

/**
 * Exact verse -> page map for this edition, produced offline by
 * `tools/build_ayah_index.py` (the PDFs carry no usable text layer, so the verse
 * numbers inside the ornamented markers are read with a vision model).
 *
 * The asset is optional: when it is absent the GO TO dialog falls back to the
 * estimate based on the Surah's page span.
 */
object AyahIndex {

    private var table: Map<Int, List<Pair<Int, Int>>> = emptyMap()

    var ready: Boolean = false
        private set

    /** Pure JSON parse, so it can be unit-tested without Android. */
    fun parse(json: String): Map<Int, List<Pair<Int, Int>>> {
        val root = runCatching { JSONObject(json) }.getOrNull() ?: return emptyMap()
        val surahs = root.optJSONObject("surahs") ?: return emptyMap()
        val out = HashMap<Int, List<Pair<Int, Int>>>()
        for (n in 1..114) {
            val arr = surahs.optJSONArray(n.toString()) ?: continue
            val list = ArrayList<Pair<Int, Int>>(arr.length())
            for (i in 0 until arr.length()) {
                val pair = arr.optJSONArray(i) ?: continue
                if (pair.length() < 2) continue
                val juzz = pair.optInt(0, -1)
                val page = pair.optInt(1, -1)
                if (juzz in 1..30 && page >= 0) list.add(juzz to page)
            }
            if (list.isNotEmpty()) out[n] = list
        }
        return out
    }

    /** Reads `assets/ayah-index.json` once. Safe to call repeatedly. */
    fun ensureLoaded(context: Context) {
        if (ready) return
        val json = runCatching {
            context.assets.open("ayah-index.json").bufferedReader().use { it.readText() }
        }.getOrNull() ?: return
        table = parse(json)
        ready = table.isNotEmpty()
    }

    /** (juzz, page) where a verse starts, or null when the index is not bundled. */
    fun pageFor(surah: Int, ayah: Int): Pair<Int, Int>? = table[surah]?.getOrNull(ayah - 1)
}
