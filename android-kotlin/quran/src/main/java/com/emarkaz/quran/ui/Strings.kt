package com.emarkaz.quran.ui

import androidx.compose.runtime.staticCompositionLocalOf
import com.emarkaz.quran.data.AppLang

/**
 * Every user-facing word in the app. English is the default; the picker in the
 * menu switches the rest on permanently (stored in DataStore).
 *
 * The mushaf pages themselves are untouched by this — they are the school's PDFs.
 */
data class UiStrings(
    val appName: String,
    val tagline: String,
    val menu: String,
    val close: String,
    val showBookmarks: String,
    val goToShelf: String,
    val setLanguage: String,
    val chooseLanguage: String,
    val bookmarks: String,
    val bookmarksEmpty: String,
    val savedPlaces: String,
    val continueReading: String,
    val previous: String,
    val next: String,
    val originalSize: String,
    val juzzWord: String,
    val pageWord: String,
    val noteTitle: String,
    val noteLabel: String,
    val save: String,
    val cancel: String,
    val addBookmark: String,
    val removeBookmark: String,
    val notAvailable: String,
    val couldNotOpen: String,
    val preparing: String,
    val goTo: String,
    val surahWord: String,
    val ayahWord: String,
    val jump: String,
    val approxNote: String
) {
    fun showBookmarksCount(n: Int): String = if (n > 0) "$showBookmarks ($n)" else showBookmarks

    fun juzzTitle(n: Int): String = "$juzzWord $n"

    fun juzzLine(juzz: Int, opener: String): String = "$juzzWord $juzz — $opener"

    fun pageOf(n: Int): String = "$pageWord $n"

    fun continueDetail(juzz: Int, opener: String, page: Int): String =
        "$juzzWord $juzz — $opener · $pageWord $page"

    fun bookmarkCount(n: Int, max: Int): String = "$n / $max $savedPlaces"
}

val EnglishStrings = UiStrings(
    appName = "Quran Juzz",
    tagline = "Complete Quran · 30 Juzz · fully offline",
    menu = "Menu",
    close = "Close",
    showBookmarks = "Show bookmarks",
    goToShelf = "Go to shelf",
    setLanguage = "App language",
    chooseLanguage = "Choose app language",
    bookmarks = "Bookmarks",
    bookmarksEmpty = "No bookmarks yet.\nTap the bookmark icon while reading — the page is saved.",
    savedPlaces = "saved places",
    continueReading = "Continue reading",
    previous = "Previous",
    next = "Next",
    originalSize = "Original size",
    juzzWord = "Juzz",
    pageWord = "page",
    noteTitle = "Bookmark with a note",
    noteLabel = "Note (optional)",
    save = "Save",
    cancel = "Cancel",
    addBookmark = "Add bookmark",
    removeBookmark = "Remove bookmark",
    notAvailable = "Not available",
    couldNotOpen = "Could not open this page",
    preparing = "Preparing mushaf",
    goTo = "GO TO",
    surahWord = "Surah",
    ayahWord = "Ayah",
    jump = "Go",
    approxNote = "The PDFs have no ayah index, so the nearest page opens."
)

private val Urdu = UiStrings(
    appName = "قرآن پارے",
    tagline = "مکمل قرآن · 30 پارے · مکمل آف لائن",
    menu = "مینو",
    close = "بند کریں",
    showBookmarks = "بُک مارکس دکھائیں",
    goToShelf = "شیلف پر جائیں",
    setLanguage = "ایپ کی زبان",
    chooseLanguage = "ایپ کی زبان منتخب کریں",
    bookmarks = "بُک مارکس",
    bookmarksEmpty = "ابھی کوئی بُک مارک نہیں۔\nپڑھتے ہوئے بُک مارک کا نشان دبائیں — صفحہ محفوظ ہو جائے گا۔",
    savedPlaces = "محفوظ مقامات",
    continueReading = "جاری رکھیں",
    previous = "پچھلا",
    next = "اگلا",
    originalSize = "اصل سائز",
    juzzWord = "پارہ",
    pageWord = "صفحہ",
    noteTitle = "نوٹ کے ساتھ بُک مارک",
    noteLabel = "نوٹ (اختیاری)",
    save = "محفوظ کریں",
    cancel = "منسوخ",
    addBookmark = "بُک مارک لگائیں",
    removeBookmark = "بُک مارک ہٹائیں",
    notAvailable = "دستیاب نہیں",
    couldNotOpen = "یہ صفحہ کھل نہیں سکا",
    preparing = "قرآن تیار ہو رہا ہے",
    goTo = "جائیں",
    surahWord = "سورۃ",
    ayahWord = "آیت",
    jump = "جائیں",
    approxNote = "ان پی ڈی ایف میں آیت کا اشاریہ نہیں، قریب ترین صفحہ کھلے گا۔"
)

private val RomanUrdu = UiStrings(
    appName = "Quran Juzz",
    tagline = "Mukammal Quran · 30 Para · mukammal offline",
    menu = "Menu",
    close = "Band karein",
    showBookmarks = "Bookmarks dekhein",
    goToShelf = "Shelf par jayein",
    setLanguage = "App ki zaban",
    chooseLanguage = "App ki zaban chunein",
    bookmarks = "Bookmarks",
    bookmarksEmpty = "Abhi koi bookmark nahi.\nPadhte waqt bookmark ka nishan dabayein — safha mehfooz ho jayega.",
    savedPlaces = "mehfooz maqamat",
    continueReading = "Jaari rakhein",
    previous = "Pichla",
    next = "Agla",
    originalSize = "Asal size",
    juzzWord = "Para",
    pageWord = "Safha",
    noteTitle = "Note ke sath bookmark",
    noteLabel = "Note (ikhtiyari)",
    save = "Mehfooz karein",
    cancel = "Mansookh",
    addBookmark = "Bookmark lagayein",
    removeBookmark = "Bookmark hatayein",
    notAvailable = "Dastiyab nahi",
    couldNotOpen = "Yeh safha khul nahi saka",
    preparing = "Quran tayyar ho raha hai",
    goTo = "Jao",
    surahWord = "Surah",
    ayahWord = "Aayat",
    jump = "Jao",
    approxNote = "In PDFs mein aayat ka index nahi, qareeb tareen safha khulega."
)

private val Hindi = UiStrings(
    appName = "क़ुरआन पारे",
    tagline = "पूरा क़ुरआन · 30 पारे · पूरी तरह ऑफ़लाइन",
    menu = "मेन्यू",
    close = "बंद करें",
    showBookmarks = "बुकमार्क देखें",
    goToShelf = "शेल्फ पर जाएँ",
    setLanguage = "ऐप की भाषा",
    chooseLanguage = "ऐप की भाषा चुनें",
    bookmarks = "बुकमार्क",
    bookmarksEmpty = "अभी कोई बुकमार्क नहीं।\nपढ़ते समय बुकमार्क का निशान दबाएँ — पृष्ठ सहेजा जाएगा।",
    savedPlaces = "सहेजे गए स्थान",
    continueReading = "पढ़ना जारी रखें",
    previous = "पिछला",
    next = "अगला",
    originalSize = "मूल आकार",
    juzzWord = "पारा",
    pageWord = "पृष्ठ",
    noteTitle = "नोट के साथ बुकमार्क",
    noteLabel = "नोट (वैकल्पिक)",
    save = "सहेजें",
    cancel = "रद्द करें",
    addBookmark = "बुकमार्क लगाएँ",
    removeBookmark = "बुकमार्क हटाएँ",
    notAvailable = "उपलब्ध नहीं",
    couldNotOpen = "यह पृष्ठ खुल नहीं सका",
    preparing = "क़ुरआन तैयार हो रहा है",
    goTo = "जाएँ",
    surahWord = "सूरा",
    ayahWord = "आयत",
    jump = "जाएँ",
    approxNote = "इन PDF में आयत का सूचकांक नहीं है, निकटतम पृष्ठ खुलेगा।"
)

private val Bangla = UiStrings(
    appName = "কুরআন পারা",
    tagline = "সম্পূর্ণ কুরআন · 30 পারা · সম্পূর্ণ অফলাইন",
    menu = "মেনু",
    close = "বন্ধ করুন",
    showBookmarks = "বুকমার্ক দেখুন",
    goToShelf = "শেলফে যান",
    setLanguage = "অ্যাপের ভাষা",
    chooseLanguage = "অ্যাপের ভাষা নির্বাচন করুন",
    bookmarks = "বুকমার্ক",
    bookmarksEmpty = "এখনও কোনো বুকমার্ক নেই।\nপড়ার সময় বুকমার্ক চিহ্নে চাপ দিন — পৃষ্ঠাটি সংরক্ষিত হবে।",
    savedPlaces = "সংরক্ষিত স্থান",
    continueReading = "পড়া চালিয়ে যান",
    previous = "আগের",
    next = "পরের",
    originalSize = "আসল আকার",
    juzzWord = "পারা",
    pageWord = "পৃষ্ঠা",
    noteTitle = "নোটসহ বুকমার্ক",
    noteLabel = "নোট (ঐচ্ছিক)",
    save = "সংরক্ষণ",
    cancel = "বাতিল",
    addBookmark = "বুকমার্ক যোগ করুন",
    removeBookmark = "বুকমার্ক সরান",
    notAvailable = "পাওয়া যাচ্ছে না",
    couldNotOpen = "এই পৃষ্ঠাটি খোলা যায়নি",
    preparing = "কুরআন প্রস্তুত হচ্ছে",
    goTo = "যান",
    surahWord = "সূরা",
    ayahWord = "আয়াত",
    jump = "যান",
    approxNote = "এই PDF-এ আয়াতের সূচি নেই, নিকটতম পৃষ্ঠা খুলবে।"
)

private val Arabic = UiStrings(
    appName = "أجزاء القرآن",
    tagline = "القرآن الكريم · 30 جزءًا · يعمل دون إنترنت",
    menu = "القائمة",
    close = "إغلاق",
    showBookmarks = "عرض العلامات",
    goToShelf = "إلى الرف",
    setLanguage = "لغة التطبيق",
    chooseLanguage = "اختر لغة التطبيق",
    bookmarks = "العلامات",
    bookmarksEmpty = "لا توجد علامات بعد.\nاضغط رمز العلامة أثناء القراءة — ستُحفظ الصفحة.",
    savedPlaces = "مواضع محفوظة",
    continueReading = "متابعة القراءة",
    previous = "السابق",
    next = "التالي",
    originalSize = "الحجم الأصلي",
    juzzWord = "الجزء",
    pageWord = "صفحة",
    noteTitle = "علامة مع ملاحظة",
    noteLabel = "ملاحظة (اختياري)",
    save = "حفظ",
    cancel = "إلغاء",
    addBookmark = "إضافة علامة",
    removeBookmark = "إزالة العلامة",
    notAvailable = "غير متوفر",
    couldNotOpen = "تعذّر فتح هذه الصفحة",
    preparing = "جارٍ تجهيز المصحف",
    goTo = "انتقل",
    surahWord = "سورة",
    ayahWord = "آية",
    jump = "انتقل",
    approxNote = "لا يوجد فهرس للآيات في هذه الملفات، ستُفتح أقرب صفحة."
)

fun stringsFor(lang: AppLang): UiStrings = when (lang) {
    AppLang.ENGLISH -> EnglishStrings
    AppLang.URDU -> Urdu
    AppLang.ROMAN_URDU -> RomanUrdu
    AppLang.HINDI -> Hindi
    AppLang.BANGLA -> Bangla
    AppLang.ARABIC -> Arabic
}

val LocalStrings = staticCompositionLocalOf { EnglishStrings }
val LocalAppLang = staticCompositionLocalOf { AppLang.ENGLISH }
val LocalSetLanguage = staticCompositionLocalOf<(AppLang) -> Unit> { {} }
