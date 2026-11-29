package com.emarkaz.quran.data

import android.content.Context
import androidx.datastore.preferences.core.booleanPreferencesKey
import androidx.datastore.preferences.core.edit
import androidx.datastore.preferences.core.intPreferencesKey
import androidx.datastore.preferences.core.longPreferencesKey
import androidx.datastore.preferences.core.stringPreferencesKey
import androidx.datastore.preferences.preferencesDataStore
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.map

private val Context.quranDataStore by preferencesDataStore(name = "quran_prefs")

/**
 * Everything the reader remembers: bookmarks, positions, page counts, language,
 * reading minutes, the Khatm plan and the reader's comfort settings.
 */
class QuranPrefs(context: Context) {

    private val store = context.applicationContext.quranDataStore

    private object Keys {
        val BOOKMARKS = stringPreferencesKey("bookmarks")
        val LAST_JUZZ = intPreferencesKey("last_juzz")
        val LAST_PAGE = intPreferencesKey("last_page")
        val LAST_AT = longPreferencesKey("last_at")
        val COUNTS = stringPreferencesKey("page_counts")
        val LANG = stringPreferencesKey("lang")

        val TOTAL_SECONDS = longPreferencesKey("total_seconds")
        val MAX_GLOBAL = intPreferencesKey("max_global")

        val KHATM_DAYS = intPreferencesKey("khatm_days")
        val KHATM_START = longPreferencesKey("khatm_start")

        val FIT_WIDTH = booleanPreferencesKey("fit_width")
        val WARM_DIM = intPreferencesKey("warm_dim")
        val VERTICAL = booleanPreferencesKey("vertical")

        fun page(n: Int) = intPreferencesKey("page_" + n)
        fun seconds(day: String) = longPreferencesKey("sec:" + day)
    }

    val bookmarks: Flow<List<Bookmark>> =
        store.data.map { BookmarkCodec.decode(it[Keys.BOOKMARKS]) }

    val last: Flow<LastRead?> = store.data.map { p ->
        val juzz = p[Keys.LAST_JUZZ] ?: return@map null
        val page = p[Keys.LAST_PAGE] ?: return@map null
        LastRead(juzz, page, p[Keys.LAST_AT] ?: 0L)
    }

    /** Interface language; English until the reader picks another one. */
    val lang: Flow<AppLang> = store.data.map { AppLang.from(it[Keys.LANG]) }

    suspend fun setLang(language: AppLang) {
        store.edit { it[Keys.LANG] = language.code }
    }

    // ---------------------------------------------------------------- reading

    val stats: Flow<ReadingStats> = store.data.map { p ->
        val now = System.currentTimeMillis()
        val daily = p.asMap().entries
            .filter { it.key.name.startsWith("sec:") }
            .associate { it.key.name.removePrefix("sec:") to (it.value as? Long ?: 0L) }
        ReadingStats(
            minutesToday = ((daily[StatsMath.dayKey(now)] ?: 0L) / 60L).toInt(),
            totalMinutes = ((p[Keys.TOTAL_SECONDS] ?: 0L) / 60L).toInt(),
            streak = StatsMath.streak(daily, now),
            furthestPage = p[Keys.MAX_GLOBAL] ?: 0
        )
    }

    /** Adds a reading tick (milliseconds spent on a page). */
    suspend fun addReadingMillis(millis: Long) {
        if (millis <= 0L) return
        val seconds = (millis / 1000L).coerceAtLeast(1L)
        val day = StatsMath.dayKey(System.currentTimeMillis())
        store.edit { p ->
            p[Keys.seconds(day)] = (p[Keys.seconds(day)] ?: 0L) + seconds
            p[Keys.TOTAL_SECONDS] = (p[Keys.TOTAL_SECONDS] ?: 0L) + seconds
        }
    }

    /** Furthest page ever reached, used by the Khatm progress ring. */
    suspend fun markFurthest(global: Int) {
        store.edit { p ->
            if (global > (p[Keys.MAX_GLOBAL] ?: 0)) p[Keys.MAX_GLOBAL] = global
        }
    }

    val khatm: Flow<KhatmPlan?> = store.data.map { p ->
        val days = p[Keys.KHATM_DAYS] ?: return@map null
        val start = p[Keys.KHATM_START] ?: return@map null
        if (days <= 0) null else KhatmPlan(days, start)
    }

    suspend fun startKhatm(days: Int) {
        store.edit { p ->
            p[Keys.KHATM_DAYS] = days
            p[Keys.KHATM_START] = System.currentTimeMillis()
        }
    }

    suspend fun clearKhatm() {
        store.edit { p ->
            p.remove(Keys.KHATM_DAYS)
            p.remove(Keys.KHATM_START)
        }
    }

    // ---------------------------------------------------------------- comfort

    val fitWidth: Flow<Boolean> = store.data.map { it[Keys.FIT_WIDTH] ?: false }
    val warmDim: Flow<Int> = store.data.map { it[Keys.WARM_DIM] ?: 0 }

    /** false = right-to-left page turn (Urdu style), true = scroll up/down. */
    val vertical: Flow<Boolean> = store.data.map { it[Keys.VERTICAL] ?: false }

    suspend fun setVertical(on: Boolean) {
        store.edit { it[Keys.VERTICAL] = on }
    }

    suspend fun setFitWidth(on: Boolean) {
        store.edit { it[Keys.FIT_WIDTH] = on }
    }

    /** 0..60 percent; 0 turns the warm overlay off. */
    suspend fun setWarmDim(percent: Int) {
        store.edit { it[Keys.WARM_DIM] = percent.coerceIn(0, 60) }
    }

    // ---------------------------------------------------------------- positions

    suspend fun savePosition(juzz: Int, page: Int) {
        store.edit { p ->
            p[Keys.LAST_JUZZ] = juzz
            p[Keys.LAST_PAGE] = page
            p[Keys.LAST_AT] = System.currentTimeMillis()
            p[Keys.page(juzz)] = page
        }
    }

    suspend fun pageFor(juzz: Int): Int = store.data.first()[Keys.page(juzz)] ?: 0

    suspend fun counts(): Map<Int, Int> =
        QuranIndex.decodeCounts(store.data.first()[Keys.COUNTS])

    suspend fun saveCounts(counts: Map<Int, Int>) {
        store.edit { it[Keys.COUNTS] = QuranIndex.encodeCounts(counts) }
    }

    // ---------------------------------------------------------------- bookmarks

    suspend fun toggleBookmark(juzz: Int, page: Int, note: String = "", color: Int = 0) {
        val now = System.currentTimeMillis()
        store.edit { p ->
            val list = BookmarkCodec.decode(p[Keys.BOOKMARKS])
            p[Keys.BOOKMARKS] =
                BookmarkCodec.encode(BookmarkCodec.toggle(list, juzz, page, note, now, color))
        }
    }

    suspend fun removeBookmark(juzz: Int, page: Int) {
        store.edit { p ->
            val list = BookmarkCodec.decode(p[Keys.BOOKMARKS])
            p[Keys.BOOKMARKS] =
                BookmarkCodec.encode(list.filterNot { it.juzz == juzz && it.page == page })
        }
    }
}
