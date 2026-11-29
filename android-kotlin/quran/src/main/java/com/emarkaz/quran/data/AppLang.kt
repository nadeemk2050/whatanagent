package com.emarkaz.quran.data

/**
 * Interface languages. The mushaf itself is Urdu/Arabic content and never changes —
 * only the app's own buttons, titles and dialogs follow this.
 */
enum class AppLang(val code: String, val label: String, val rtl: Boolean) {
    ENGLISH("en", "English", false),
    URDU("ur", "اردو", true),
    ROMAN_URDU("ur-rm", "Roman Urdu", false),
    HINDI("hi", "हिन्दी", false),
    BANGLA("bn", "বাংলা", false),
    ARABIC("ar", "العربية", true);

    companion object {
        /** English is the default until the reader picks something else. */
        fun from(code: String?): AppLang = entries.firstOrNull { it.code == code } ?: ENGLISH
    }
}
