package com.emarkaz.quran

import com.emarkaz.quran.data.AppLang
import com.emarkaz.quran.data.AyahIndex
import com.emarkaz.quran.data.Bookmark
import com.emarkaz.quran.data.BookmarkCodec
import com.emarkaz.quran.data.Library
import com.emarkaz.quran.data.QuranIndex
import com.emarkaz.quran.data.Segment
import com.emarkaz.quran.data.SURAHS
import com.emarkaz.quran.data.StatsMath
import com.emarkaz.quran.data.SurahIndex
import com.emarkaz.quran.data.When
import com.emarkaz.quran.ui.stringsFor
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class LibraryTest {

    @Test
    fun `all thirty juzz are listed in order`() {
        assertEquals(30, Library.all.size)
        assertEquals((1..30).toList(), Library.all.map { it.number })
    }

    @Test
    fun `every juzz has an opener`() {
        assertTrue(Library.all.all { it.opener.isNotBlank() })
    }

    @Test
    fun `asset names are zero padded`() {
        assertEquals("quran/juzz-01.pdf", Library.assetPath(1))
        assertEquals("quran/juzz-29.pdf", Library.assetPath(29))
        assertEquals("quran/juzz-30.pdf", Library.assetPath(30))
    }

    @Test
    fun `available juzz come from the asset folder`() {
        assertEquals(setOf(1, 30), Library.availableFrom(arrayOf("juzz-01.pdf", "juzz-30.pdf")))
        assertEquals(emptySet<Int>(), Library.availableFrom(null))
        assertEquals(emptySet<Int>(), Library.availableFrom(arrayOf("notes.txt", "juzz-1.pdf")))
    }

    @Test
    fun `missing para 29 is still defined so it can be dropped in later`() {
        assertEquals("تبارک الذی", Library.byNumber(29)?.opener)
        assertNull(Library.byNumber(31))
    }
}

class BookmarkCodecTest {

    private fun at(n: Int) = Bookmark(juzz = n, page = 3, note = "", createdAt = 1000L + n)

    @Test
    fun `round trip keeps every field`() {
        val list = listOf(
            Bookmark(1, 0, "", 10L),
            Bookmark(12, 7, "یہاں رکنا ہے", 20L),
            Bookmark(30, 2, "", 30L)
        )
        val back = BookmarkCodec.decode(BookmarkCodec.encode(list))
        assertEquals(list, back)
    }

    @Test
    fun `bad or empty json is ignored`() {
        assertEquals(emptyList<Bookmark>(), BookmarkCodec.decode(null))
        assertEquals(emptyList<Bookmark>(), BookmarkCodec.decode(""))
        assertEquals(emptyList<Bookmark>(), BookmarkCodec.decode("not json"))
        assertEquals(emptyList<Bookmark>(), BookmarkCodec.decode("[{\"juzz\":99,\"page\":1}]"))
    }

    @Test
    fun `tap adds and a second tap removes`() {
        val added = BookmarkCodec.toggle(emptyList(), juzz = 5, page = 9, note = "", now = 1L)
        assertEquals(1, added.size)
        assertEquals("5:9", added[0].id)

        val removed = BookmarkCodec.toggle(added, juzz = 5, page = 9, note = "", now = 2L)
        assertTrue(removed.isEmpty())
    }

    @Test
    fun `a note updates the existing bookmark instead of adding a second`() {
        val first = BookmarkCodec.toggle(emptyList(), 2, 4, "پہلا نوٹ", 1L)
        val second = BookmarkCodec.toggle(first, 2, 4, "نیا نوٹ", 2L)
        assertEquals(1, second.size)
        assertEquals("نیا نوٹ", second[0].note)
        assertEquals(1L, second[0].createdAt)
    }

    @Test
    fun `newest bookmark is first`() {
        var list = emptyList<Bookmark>()
        for (n in 1..3) list = BookmarkCodec.toggle(list, n, 0, "", n.toLong())
        assertEquals(listOf(3, 2, 1), list.map { it.juzz })
        assertEquals(3, BookmarkCodec.decode(BookmarkCodec.encode(list)).size)
        assertEquals(3, BookmarkCodec.decode(BookmarkCodec.encode(list)).first().juzz)
        assertEquals(7, at(7).juzz)
    }

    @Test
    fun `the fifty-first bookmark drops the oldest one`() {
        var list = emptyList<Bookmark>()
        for (n in 1..55) list = BookmarkCodec.toggle(list, juzz = (n % 30) + 1, page = n, note = "", now = n.toLong())

        assertEquals(BookmarkCodec.MAX_BOOKMARKS, list.size)
        assertEquals(50, list.size)
        // newest stays at the head, the six oldest fall off the tail
        assertEquals(55, list.first().page)
        assertEquals(6, list.last().page)
    }

    @Test
    fun `decode never returns more than fifty`() {
        val big = (1..80).joinToString(",") { "{\"juzz\":1,\"page\":$it,\"note\":\"\",\"createdAt\":$it}" }
        assertEquals(50, BookmarkCodec.decode("[$big]").size)
    }

    @Test
    fun `a colour survives the round trip`() {
        val list = listOf(Bookmark(3, 7, "", 5L, color = 4))
        val back = BookmarkCodec.decode(BookmarkCodec.encode(list))
        assertEquals(4, back[0].color)
    }

    @Test
    fun `a colour alone keeps the bookmark, and clearing it removes it`() {
        val colored = BookmarkCodec.toggle(emptyList(), 4, 2, "", 1L, color = 3)
        assertEquals(1, colored.size)
        assertEquals(3, colored[0].color)

        val still = BookmarkCodec.toggle(colored, 4, 2, "", 2L, color = 5)
        assertEquals(1, still.size)
        assertEquals(5, still[0].color)

        val cleared = BookmarkCodec.toggle(still, 4, 2, "", 3L, color = 0)
        assertTrue(cleared.isEmpty())
    }
}

class WhenTest {

    @Test
    fun `today is labelled with the time only`() {
        val base = java.util.Calendar.getInstance().apply {
            set(2026, java.util.Calendar.NOVEMBER, 28, 9, 5, 0)
            set(java.util.Calendar.MILLISECOND, 0)
        }
        val later = base.clone() as java.util.Calendar
        later.add(java.util.Calendar.HOUR_OF_DAY, 3)
        assertEquals("آج · 09:05", When.label(base.timeInMillis, later.timeInMillis))
    }

    @Test
    fun `yesterday is labelled کل`() {
        val stamp = java.util.Calendar.getInstance().apply {
            set(2026, java.util.Calendar.NOVEMBER, 27, 18, 40, 0)
            set(java.util.Calendar.MILLISECOND, 0)
        }
        val now = java.util.Calendar.getInstance().apply {
            set(2026, java.util.Calendar.NOVEMBER, 28, 8, 0, 0)
        }
        assertEquals("کل · 18:40", When.label(stamp.timeInMillis, now.timeInMillis))
    }

    @Test
    fun `older stamps get the full date`() {
        val stamp = java.util.Calendar.getInstance().apply {
            set(2026, java.util.Calendar.JANUARY, 5, 21, 10, 0)
            set(java.util.Calendar.MILLISECOND, 0)
        }
        val now = java.util.Calendar.getInstance().apply {
            set(2026, java.util.Calendar.NOVEMBER, 28, 8, 0, 0)
        }
        assertEquals("05/01/2026 · 21:10", When.label(stamp.timeInMillis, now.timeInMillis))
    }

    @Test
    fun `a missing timestamp prints nothing`() {
        assertEquals("", When.label(0L))
    }
}

class QuranIndexTest {

    private val segs = listOf(Segment(1, 65), Segment(2, 64), Segment(3, 20))

    @Test
    fun `the mushaf is one continuous run of pages`() {
        assertEquals(149, QuranIndex.total(segs))
        assertEquals(1 to 0, QuranIndex.locate(segs, 0))
        assertEquals(1 to 64, QuranIndex.locate(segs, 64))
        assertEquals(2 to 0, QuranIndex.locate(segs, 65))
        assertEquals(2 to 63, QuranIndex.locate(segs, 128))
        assertEquals(3 to 0, QuranIndex.locate(segs, 129))
    }

    @Test
    fun `locate clamps past the end`() {
        assertEquals(3 to 19, QuranIndex.locate(segs, 500))
    }

    @Test
    fun `global page of a juzz start`() {
        assertEquals(0, QuranIndex.globalOf(segs, 1, 0))
        assertEquals(65, QuranIndex.globalOf(segs, 2, 0))
        assertEquals(129, QuranIndex.globalOf(segs, 3, 0))
        assertEquals(64, QuranIndex.globalOf(segs, 1, 500))
        assertEquals(0, QuranIndex.globalOf(segs, 29, 3))
    }

    @Test
    fun `global and local round trip everywhere`() {
        for (j in listOf(1, 2, 3)) {
            for (p in 0 until QuranIndex.countOf(segs, j)) {
                val global = QuranIndex.globalOf(segs, j, p)
                assertEquals(j to p, QuranIndex.locate(segs, global))
            }
        }
    }

    @Test
    fun `build keeps the mushaf order and skips unreadable juzz`() {
        val built = QuranIndex.build(mapOf(3 to 20, 1 to 65), Library.all)
        assertEquals(listOf(Segment(1, 65), Segment(3, 20)), built)
        assertEquals(emptyList<Segment>(), QuranIndex.build(emptyMap(), Library.all))
    }

    @Test
    fun `page counts survive the disk round trip`() {
        val counts = mapOf(1 to 65, 2 to 64, 30 to 67)
        assertEquals(counts, QuranIndex.decodeCounts(QuranIndex.encodeCounts(counts)))
        assertEquals(emptyMap<Int, Int>(), QuranIndex.decodeCounts(null))
        assertEquals(emptyMap<Int, Int>(), QuranIndex.decodeCounts("nonsense"))
        assertEquals(mapOf(4 to 10), QuranIndex.decodeCounts("0:5,31:4,3:0,4:10"))
    }
}

class LanguageTest {

    @Test
    fun `english is the default`() {
        assertEquals(AppLang.ENGLISH, AppLang.from(null))
        assertEquals(AppLang.ENGLISH, AppLang.from(""))
        assertEquals(AppLang.ENGLISH, AppLang.from("xx"))
        assertEquals(AppLang.URDU, AppLang.from("ur"))
        assertEquals(AppLang.BANGLA, AppLang.from("bn"))
    }

    @Test
    fun `only arabic and urdu read right to left`() {
        assertTrue(AppLang.ARABIC.rtl)
        assertTrue(AppLang.URDU.rtl)
        assertFalse(AppLang.ENGLISH.rtl)
        assertFalse(AppLang.ROMAN_URDU.rtl)
        assertFalse(AppLang.HINDI.rtl)
        assertFalse(AppLang.BANGLA.rtl)
    }

    @Test
    fun `every language has a full set of words`() {
        val labels = AppLang.entries.map { it.label }
        assertEquals(AppLang.entries.size, labels.toSet().size)

        for (lang in AppLang.entries) {
            val s = stringsFor(lang)
            val all = listOf(
                s.appName, s.tagline, s.menu, s.close, s.showBookmarks, s.goToShelf,
                s.setLanguage, s.chooseLanguage, s.bookmarks, s.bookmarksEmpty,
                s.savedPlaces, s.continueReading, s.previous, s.next, s.originalSize,
                s.juzzWord, s.pageWord, s.noteTitle, s.noteLabel, s.save, s.cancel,
                s.addBookmark, s.removeBookmark, s.notAvailable, s.couldNotOpen, s.preparing,
                s.goTo, s.surahWord, s.ayahWord, s.jump, s.approxNote
            )
            assertTrue(lang.code + " has a blank string", all.all { it.isNotBlank() })
        }
    }

    @Test
    fun `phrases use the chosen language`() {
        assertEquals("Juzz 3", stringsFor(AppLang.ENGLISH).juzzTitle(3))
        assertEquals("Para 3", stringsFor(AppLang.ROMAN_URDU).juzzTitle(3))
        assertEquals("پارہ 3", stringsFor(AppLang.URDU).juzzTitle(3))
        assertEquals("الجزء 3", stringsFor(AppLang.ARABIC).juzzTitle(3))
        assertEquals("पारा 3", stringsFor(AppLang.HINDI).juzzTitle(3))
        assertEquals("পারা 3", stringsFor(AppLang.BANGLA).juzzTitle(3))
        assertEquals("page 7", stringsFor(AppLang.ENGLISH).pageOf(7))
        assertEquals("Safha 7", stringsFor(AppLang.ROMAN_URDU).pageOf(7))
    }
}

class SurahIndexTest {

    private val segs = listOf(
        Segment(1, 67),
        Segment(2, 65),
        Segment(3, 65),
        Segment(15, 70),
        Segment(30, 121)
    )

    @Test
    fun `all 114 surahs are listed in order`() {
        assertEquals(114, SURAHS.size)
        assertEquals((1..114).toList(), SURAHS.map { it.n })
        assertTrue(SURAHS.all { it.ar.isNotBlank() && it.en.isNotBlank() && it.ayahs > 0 })
    }

    @Test
    fun `only para 29 surahs are missing`() {
        assertEquals((67..77).toList(), SURAHS.filter { !SurahIndex.isAvailable(it) }.map { it.n })
    }

    @Test
    fun `known surah starts match the pdf outlines`() {
        assertEquals(1 to 1, SurahIndex.byNumber(1)?.let { it.juzz to it.page })
        assertEquals(1 to 3, SurahIndex.byNumber(2)?.let { it.juzz to it.page })
        assertEquals(3 to 24, SurahIndex.byNumber(3)?.let { it.juzz to it.page })
        assertEquals(15 to 41, SurahIndex.byNumber(18)?.let { it.juzz to it.page })
        assertEquals(30 to 1, SurahIndex.byNumber(78)?.let { it.juzz to it.page })
        assertEquals(30 to 119, SurahIndex.byNumber(114)?.let { it.juzz to it.page })
    }

    @Test
    fun `search matches arabic and latin`() {
        assertEquals(114, SurahIndex.search("").size)
        assertEquals(18, SurahIndex.search("kahf").first().n)
        assertEquals(18, SurahIndex.search("الكهف").first().n)
        assertEquals(36, SurahIndex.search("ya-sin").first().n)
    }

    @Test
    fun `ayah estimate stays inside the right surah`() {
        val baqarah = SurahIndex.byNumber(2)!!
        val (juzz, page) = SurahIndex.estimateAyah(segs, baqarah, 255)!!
        assertEquals(3, juzz)
        assertTrue(page >= 0)

        // The first ayah is the first page of the surah.
        assertEquals(1 to 3, SurahIndex.estimateAyah(segs, baqarah, 1))

        // Para 29 is missing, so it cannot estimate at all.
        assertNull(SurahIndex.estimateAyah(segs, SurahIndex.byNumber(67)!!, 5))
    }
}

class StatsMathTest {

    private fun day(offset: Int): String {
        val c = java.util.Calendar.getInstance()
        c.add(java.util.Calendar.DAY_OF_YEAR, offset)
        return StatsMath.dayKey(c.timeInMillis)
    }

    @Test
    fun `streak counts consecutive days`() {
        val now = System.currentTimeMillis()
        val daily = mapOf(
            day(0) to 120L,
            day(-1) to 120L,
            day(-2) to 120L,
            day(-4) to 120L
        )
        assertEquals(3, StatsMath.streak(daily, now))
    }

    @Test
    fun `a streak survives until today is read`() {
        val now = System.currentTimeMillis()
        assertEquals(2, StatsMath.streak(mapOf(day(-1) to 120L, day(-2) to 120L), now))
    }

    @Test
    fun `a few seconds do not count as a reading day`() {
        val now = System.currentTimeMillis()
        assertEquals(0, StatsMath.streak(mapOf(day(0) to 30L), now))
    }

    @Test
    fun `pages per day rounds up`() {
        assertEquals(10, StatsMath.pagesPerDay(30, 3))
        assertEquals(1, StatsMath.pagesPerDay(1, 30))
        assertEquals(0, StatsMath.pagesPerDay(0, 30))
    }

    @Test
    fun `plan day numbers stay inside the plan`() {
        val now = System.currentTimeMillis()
        assertEquals(1, StatsMath.dayNumber(now, now, 30))
        assertEquals(30, StatsMath.daysLeft(now, now, 30))
        assertEquals(1, StatsMath.dayNumber(now, now, 1))
    }
}

class AyahIndexTest {

    @Test
    fun `the generated index parses into verse pages`() {
        val json = "{\"surahs\":{\"1\":[[1,1],[1,1],[1,2]],\"2\":[[1,3],[2,10]]}}"
        val table = AyahIndex.parse(json)
        assertEquals(1 to 1, table[1]?.get(0))
        assertEquals(1 to 2, table[1]?.get(2))
        assertEquals(2 to 10, table[2]?.get(1))
        assertNull(table[3])
    }

    @Test
    fun `a missing or broken index is simply empty`() {
        assertTrue(AyahIndex.parse("not json").isEmpty())
        assertTrue(AyahIndex.parse("{}").isEmpty())
        assertTrue(AyahIndex.parse("{\"surahs\":{\"1\":[]}}").isEmpty())
    }
}
