package com.emarkaz.quran.data

import org.json.JSONArray
import org.json.JSONObject

/**
 * A saved place: one bookmark per page, so the id is "juzz:page".
 * `note` is optional; an empty note is a plain "stop here" marker.
 */
data class Bookmark(
    val juzz: Int,
    val page: Int,
    val note: String,
    val createdAt: Long,
    /** 0 = no colour, 1..5 = palette index. */
    val color: Int = 0
) {
    val id: String get() = juzz.toString() + ":" + page
}

data class LastRead(val juzz: Int, val page: Int, val at: Long)

/** JSON in, JSON out — no Room schema to migrate while the app is young. */
object BookmarkCodec {

    /** Hard ceiling. A 51st bookmark silently drops the oldest one. */
    const val MAX_BOOKMARKS = 50

    fun encode(list: List<Bookmark>): String {
        val arr = JSONArray()
        for (b in list) {
            arr.put(
                JSONObject()
                    .put("juzz", b.juzz)
                    .put("page", b.page)
                    .put("note", b.note)
                    .put("createdAt", b.createdAt)
                    .put("color", b.color)
            )
        }
        return arr.toString()
    }

    fun decode(raw: String?): List<Bookmark> {
        if (raw.isNullOrBlank()) return emptyList()
        val arr = runCatching { JSONArray(raw) }.getOrNull() ?: return emptyList()
        val out = ArrayList<Bookmark>(arr.length())
        for (i in 0 until arr.length()) {
            val o = arr.optJSONObject(i) ?: continue
            val juzz = o.optInt("juzz", 0)
            val page = o.optInt("page", -1)
            if (juzz !in 1..30 || page < 0) continue
            out.add(
                Bookmark(
                    juzz = juzz,
                    page = page,
                    note = o.optString("note", ""),
                    createdAt = o.optLong("createdAt", 0L),
                    color = o.optInt("color", 0).coerceIn(0, 5)
                )
            )
        }
        return out.take(MAX_BOOKMARKS)
    }

    /**
     * One entry per page; newest first, so the list screen needs no sorting and the
     * oldest falls off the end once [MAX_BOOKMARKS] is reached.
     */
    fun toggle(
        list: List<Bookmark>,
        juzz: Int,
        page: Int,
        note: String,
        now: Long,
        color: Int = 0
    ): List<Bookmark> {
        val id = juzz.toString() + ":" + page
        val existing = list.indexOfFirst { it.id == id }
        return when {
            existing >= 0 && note.isBlank() && color == 0 -> list.filterNot { it.id == id }
            existing >= 0 -> list.toMutableList().also {
                it[existing] = it[existing].copy(
                    note = note.ifBlank { it[existing].note },
                    color = if (color == 0) it[existing].color else color
                )
            }
            else -> (listOf(Bookmark(juzz, page, note, now, color)) + list).take(MAX_BOOKMARKS)
        }
    }
}
