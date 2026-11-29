package com.emarkaz.quran.data

import android.content.Context
import android.os.Build

/**
 * The installed build, so the menu can show it. Used to answer the only question
 * that matters after a reinstall: "am I actually running the new version?"
 */
object BuildInfo {

    var versionName: String = ""
        private set
    var versionCode: Long = 0L
        private set

    fun load(context: Context) {
        runCatching {
            val info = context.packageManager.getPackageInfo(context.packageName, 0)
            versionName = info.versionName ?: ""
            versionCode = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                info.longVersionCode
            } else {
                @Suppress("DEPRECATION")
                info.versionCode.toLong()
            }
        }
    }

    /** "v1.1.1 (4)", or an empty string if the package manager said nothing. */
    fun label(): String =
        if (versionName.isBlank()) "" else "v" + versionName + " (" + versionCode + ")"
}
