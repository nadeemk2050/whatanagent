package com.emarkaz.quran.data

import java.text.SimpleDateFormat
import java.util.Calendar
import java.util.Date
import java.util.Locale

data class ReadingStats(
    val minutesToday: Int = 0,
    val totalMinutes: Int = 0,
    val streak: Int = 0,
    val furthestPage: Int = 0
)

data class KhatmPlan(val days: Int, val startedAt: Long)

/** Pure date/streak maths, so it can be unit-tested without Android. */
object StatsMath {

    private val dayFormat = SimpleDateFormat("yyyy-MM-dd", Locale.US)

    fun dayKey(millis: Long): String = dayFormat.format(Date(millis))

    /**
     * Consecutive days with at least one minute read, ending today (or yesterday,
     * so a streak is not lost before the reader opens the app today).
     */
    fun streak(dailySeconds: Map<String, Long>, now: Long): Int {
        val cal = Calendar.getInstance()
        cal.timeInMillis = now
        if ((dailySeconds[dayKey(cal.timeInMillis)] ?: 0L) < 60L) {
            cal.add(Calendar.DAY_OF_YEAR, -1)
        }
        var count = 0
        while (true) {
            val key = dayKey(cal.timeInMillis)
            if ((dailySeconds[key] ?: 0L) < 60L) break
            count++
            if (count > 3650) break
            cal.add(Calendar.DAY_OF_YEAR, -1)
        }
        return count
    }

    /** Pages still needed each day to finish in [daysLeft] days. */
    fun pagesPerDay(remaining: Int, daysLeft: Int): Int {
        if (remaining <= 0) return 0
        return ((remaining + daysLeft.coerceAtLeast(1) - 1) / daysLeft.coerceAtLeast(1))
    }

    /** Day number of the plan (1-based), clamped to the plan length. */
    fun dayNumber(startedAt: Long, now: Long, days: Int): Int {
        val start = Calendar.getInstance().apply {
            timeInMillis = startedAt
            set(Calendar.HOUR_OF_DAY, 0)
            set(Calendar.MINUTE, 0)
            set(Calendar.SECOND, 0)
            set(Calendar.MILLISECOND, 0)
        }
        val today = Calendar.getInstance().apply {
            timeInMillis = now
            set(Calendar.HOUR_OF_DAY, 0)
            set(Calendar.MINUTE, 0)
            set(Calendar.SECOND, 0)
            set(Calendar.MILLISECOND, 0)
        }
        val diff = ((today.timeInMillis - start.timeInMillis) / 86_400_000L).toInt()
        return (diff + 1).coerceIn(1, days.coerceAtLeast(1))
    }

    fun daysLeft(startedAt: Long, now: Long, days: Int): Int =
        (days - dayNumber(startedAt, now, days) + 1).coerceAtLeast(1)
}
