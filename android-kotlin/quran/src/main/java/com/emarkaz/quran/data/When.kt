package com.emarkaz.quran.data

import java.text.SimpleDateFormat
import java.util.Calendar
import java.util.Date
import java.util.Locale

/** "آج · 09:05", "کل · 18:40" or "05/01/2026 · 21:10" for a bookmark. */
object When {

    fun label(millis: Long, now: Long = System.currentTimeMillis()): String {
        if (millis <= 0L) return ""
        val time = SimpleDateFormat("HH:mm", Locale.US)
        val stamp = Calendar.getInstance().apply { timeInMillis = millis }
        val today = Calendar.getInstance().apply { timeInMillis = now }
        val yesterday = Calendar.getInstance().apply {
            timeInMillis = now
            add(Calendar.DAY_OF_YEAR, -1)
        }

        val hhmm = time.format(Date(millis))
        val sameYear = stamp.get(Calendar.YEAR) == today.get(Calendar.YEAR)
        if (sameYear && stamp.get(Calendar.DAY_OF_YEAR) == today.get(Calendar.DAY_OF_YEAR)) {
            return "آج · " + hhmm
        }
        if (sameYear && stamp.get(Calendar.DAY_OF_YEAR) == yesterday.get(Calendar.DAY_OF_YEAR)) {
            return "کل · " + hhmm
        }
        return SimpleDateFormat("dd/MM/yyyy", Locale.US).format(Date(millis)) + " · " + hhmm
    }
}
