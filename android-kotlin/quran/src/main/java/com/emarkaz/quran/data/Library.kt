package com.emarkaz.quran.data

import android.content.Context

/**
 * The 30 Juzz of the Quran. The opener is the first words of each Juzz, which is
 * how the printed mushaf labels them.
 *
 * Para 29 (تبارک الذی) was not on the school page when the app was built. It is
 * listed here anyway: drop `juzz-29.pdf` into `assets/quran/`, rebuild, and the
 * tile becomes readable with no code change.
 */
data class Juzz(val number: Int, val opener: String)

object Library {

    val all: List<Juzz> = listOf(
        Juzz(1, "الم"),
        Juzz(2, "سیقول"),
        Juzz(3, "تلک الرسل"),
        Juzz(4, "لن تنالوا"),
        Juzz(5, "والمحصنت"),
        Juzz(6, "لا یحب اللہ"),
        Juzz(7, "واذا سمعوا"),
        Juzz(8, "ولو اننا"),
        Juzz(9, "قال الملا"),
        Juzz(10, "واعلموا"),
        Juzz(11, "یعتذرون"),
        Juzz(12, "وما من دآبۃ"),
        Juzz(13, "وما ابرئ"),
        Juzz(14, "ربما"),
        Juzz(15, "سبحان الذی"),
        Juzz(16, "قال الم"),
        Juzz(17, "اقترب للناس"),
        Juzz(18, "قد افلح"),
        Juzz(19, "وقال الذین"),
        Juzz(20, "امن خلق"),
        Juzz(21, "اتل ما"),
        Juzz(22, "ومن یقنت"),
        Juzz(23, "وما لی"),
        Juzz(24, "فمن اظلم"),
        Juzz(25, "الیہ یرد"),
        Juzz(26, "حم"),
        Juzz(27, "قال فما خطبکم"),
        Juzz(28, "قد سمع اللہ"),
        Juzz(29, "تبارک الذی"),
        Juzz(30, "عم")
    )

    fun byNumber(n: Int): Juzz? = all.firstOrNull { it.number == n }

    /** Path inside the APK assets. */
    fun assetPath(n: Int): String = "quran/juzz-" + n.toString().padStart(2, '0') + ".pdf"

    /** Which Juzz are actually bundled, read from the asset folder. */
    fun available(context: Context): Set<Int> =
        availableFrom(runCatching { context.assets.list("quran") }.getOrNull())

    /** Pure part of [available], so it can be unit-tested without Android. */
    fun availableFrom(names: Array<String>?): Set<Int> {
        val pattern = Regex("""juzz-(\d{2})\.pdf""")
        return (names ?: emptyArray())
            .mapNotNull { pattern.matchEntire(it)?.groupValues?.get(1)?.toIntOrNull() }
            .toSet()
    }
}
