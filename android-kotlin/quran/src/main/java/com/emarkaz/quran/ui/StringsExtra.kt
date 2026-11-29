package com.emarkaz.quran.ui

import androidx.compose.runtime.staticCompositionLocalOf
import com.emarkaz.quran.data.AppLang

/**
 * Words added with the reading-habits and reader-comfort features. Kept in their
 * own class so the main string table stays readable.
 */
data class ExtraStrings(
    val progress: String,
    val khatm: String,
    val today: String,
    val streak: String,
    val total: String,
    val start: String,
    val reset: String,
    val daysWord: String,
    val perDay: String,
    val sharePage: String,
    val fitWidth: String,
    val warmDim: String,
    val hifz: String,
    val tapToReveal: String,
    val revealed: String,
    val minutes: String,
    val vertical: String
)

private val English = ExtraStrings(
    progress = "My progress",
    khatm = "Khatm plan",
    today = "today",
    streak = "streak",
    total = "total",
    start = "Start",
    reset = "Reset",
    daysWord = "days",
    perDay = "pages / day",
    sharePage = "Share page",
    fitWidth = "Fit width",
    warmDim = "Warm dim",
    hifz = "Hifz mode",
    tapToReveal = "Tap to reveal",
    revealed = "Revealed",
    minutes = "min",
    vertical = "Scroll up / down"
)

private val Urdu = ExtraStrings(
    progress = "میری پیش رفت",
    khatm = "ختمِ قرآن منصوبہ",
    today = "آج",
    streak = "تسلسل",
    total = "کل",
    start = "شروع کریں",
    reset = "دوبارہ سیٹ کریں",
    daysWord = "دن",
    perDay = "صفحے / دن",
    sharePage = "صفحہ شیئر کریں",
    fitWidth = "چوڑائی کے مطابق",
    warmDim = "ہلکی روشنی",
    hifz = "حفظ موڈ",
    tapToReveal = "دیکھنے کے لیے دبائیں",
    revealed = "دیکھا گیا",
    minutes = "منٹ",
    vertical = "اوپر نیچے اسکرول"
)

private val RomanUrdu = ExtraStrings(
    progress = "Meri progress",
    khatm = "Khatm plan",
    today = "aaj",
    streak = "streak",
    total = "kul",
    start = "Shuru karein",
    reset = "Reset",
    daysWord = "din",
    perDay = "safhe / din",
    sharePage = "Safha share karein",
    fitWidth = "Chaurai ke mutabiq",
    warmDim = "Halki roshni",
    hifz = "Hifz mode",
    tapToReveal = "Dekhne ke liye dabayein",
    revealed = "Dekha gaya",
    minutes = "min",
    vertical = "Upar neeche scroll"
)

private val Hindi = ExtraStrings(
    progress = "मेरी प्रगति",
    khatm = "ख़त्म योजना",
    today = "आज",
    streak = "लगातार",
    total = "कुल",
    start = "शुरू करें",
    reset = "रीसेट",
    daysWord = "दिन",
    perDay = "पृष्ठ / दिन",
    sharePage = "पृष्ठ साझा करें",
    fitWidth = "चौड़ाई के अनुसार",
    warmDim = "हल्की रोशनी",
    hifz = "हिफ़्ज़ मोड",
    tapToReveal = "देखने के लिए दबाएँ",
    revealed = "देखा गया",
    minutes = "मिनट",
    vertical = "ऊपर-नीचे स्क्रॉल"
)

private val Bangla = ExtraStrings(
    progress = "আমার অগ্রগতি",
    khatm = "খতম পরিকল্পনা",
    today = "আজ",
    streak = "ধারাবাহিকতা",
    total = "মোট",
    start = "শুরু করুন",
    reset = "রিসেট",
    daysWord = "দিন",
    perDay = "পৃষ্ঠা / দিন",
    sharePage = "পৃষ্ঠা শেয়ার করুন",
    fitWidth = "প্রস্থ অনুযায়ী",
    warmDim = "হালকা আলো",
    hifz = "হিফজ মোড",
    tapToReveal = "দেখতে চাপ দিন",
    revealed = "দেখা হয়েছে",
    minutes = "মিনিট",
    vertical = "উপর-নিচে স্ক্রল"
)

private val Arabic = ExtraStrings(
    progress = "تقدّمي",
    khatm = "خطة الختمة",
    today = "اليوم",
    streak = "التتابع",
    total = "الإجمالي",
    start = "ابدأ",
    reset = "إعادة",
    daysWord = "أيام",
    perDay = "صفحات / يوم",
    sharePage = "مشاركة الصفحة",
    fitWidth = "عرض الصفحة",
    warmDim = "إضاءة دافئة",
    hifz = "وضع الحفظ",
    tapToReveal = "اضغط للكشف",
    revealed = "تم الكشف",
    minutes = "دقيقة",
    vertical = "تمرير عمودي"
)

fun extraFor(lang: AppLang): ExtraStrings = when (lang) {
    AppLang.ENGLISH -> English
    AppLang.URDU -> Urdu
    AppLang.ROMAN_URDU -> RomanUrdu
    AppLang.HINDI -> Hindi
    AppLang.BANGLA -> Bangla
    AppLang.ARABIC -> Arabic
}

val LocalExtra = staticCompositionLocalOf { English }
