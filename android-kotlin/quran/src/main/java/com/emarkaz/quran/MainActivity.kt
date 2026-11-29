package com.emarkaz.quran

import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.BackHandler
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.size
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.emarkaz.quran.data.AppLang
import com.emarkaz.quran.data.AyahIndex
import com.emarkaz.quran.data.Bookmark
import com.emarkaz.quran.data.BuildInfo
import com.emarkaz.quran.data.KhatmPlan
import com.emarkaz.quran.data.LastRead
import com.emarkaz.quran.data.Library
import com.emarkaz.quran.data.QuranIndex
import com.emarkaz.quran.data.QuranPrefs
import com.emarkaz.quran.data.ReadingStats
import com.emarkaz.quran.data.Segment
import com.emarkaz.quran.pdf.PdfDocument
import com.emarkaz.quran.ui.BookmarksScreen
import com.emarkaz.quran.ui.HomeScreen
import com.emarkaz.quran.ui.LocalStrings
import com.emarkaz.quran.ui.ProgressScreen
import com.emarkaz.quran.ui.QuranTheme
import com.emarkaz.quran.ui.ReaderScreen
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        BuildInfo.load(applicationContext)
        val startUri = intent?.dataString
        setContent { QuranApp(startUri) }
    }
}

private sealed interface Screen {
    data object Home : Screen
    data object Bookmarks : Screen
    data object Progress : Screen
    data class Reader(val juzz: Int, val startPage: Int) : Screen
}

@Composable
private fun QuranApp(startUri: String?) {
    val context = LocalContext.current
    val prefs = remember { QuranPrefs(context) }
    val scope = rememberCoroutineScope()

    var screen by remember { mutableStateOf<Screen>(Screen.Home) }
    var available by remember { mutableStateOf<Set<Int>?>(null) }
    var segments by remember { mutableStateOf<List<Segment>?>(null) }
    var prepared by remember { mutableStateOf(0 to 0) }
    var bookmarks by remember { mutableStateOf<List<Bookmark>>(emptyList()) }
    var last by remember { mutableStateOf<LastRead?>(null) }
    var lang by remember { mutableStateOf(AppLang.ENGLISH) }
    var stats by remember { mutableStateOf(ReadingStats()) }
    var khatm by remember { mutableStateOf<KhatmPlan?>(null) }
    var fitWidth by remember { mutableStateOf(false) }
    var vertical by remember { mutableStateOf(false) }
    var warmDim by remember { mutableStateOf(0) }

    // Which Juzz are bundled, and how many pages each one has. The counts are
    // measured once with PdfRenderer and cached, so this is instant afterwards.
    LaunchedEffect(Unit) {
        val avail = withContext(Dispatchers.IO) { Library.available(context) }
        available = avail

        var counts = prefs.counts().filterKeys { it in avail }
        val todo = avail.sorted().filter { it !in counts }
        prepared = (avail.size - todo.size) to avail.size

        for (n in todo) {
            val doc = runCatching { PdfDocument.open(context, n) }.getOrNull()
            val pages = doc?.pageCount ?: 0
            if (doc != null) doc.close()
            if (pages > 0) {
                counts = counts + (n to pages)
                prefs.saveCounts(counts)
            }
            prepared = (prepared.first + 1) to avail.size
        }

        prefs.saveCounts(counts)
        segments = QuranIndex.build(counts, Library.all)
    }

    LaunchedEffect(Unit) { prefs.bookmarks.collect { bookmarks = it } }
    LaunchedEffect(Unit) { prefs.last.collect { last = it } }
    LaunchedEffect(Unit) { prefs.lang.collect { lang = it } }
    LaunchedEffect(Unit) { prefs.stats.collect { stats = it } }
    LaunchedEffect(Unit) { prefs.khatm.collect { khatm = it } }
    LaunchedEffect(Unit) { prefs.fitWidth.collect { fitWidth = it } }
    LaunchedEffect(Unit) { prefs.vertical.collect { vertical = it } }
    LaunchedEffect(Unit) { prefs.warmDim.collect { warmDim = it } }

    LaunchedEffect(Unit) { withContext(Dispatchers.IO) { AyahIndex.ensureLoaded(context) } }

    // Launcher shortcuts: quran://continue, quran://juzz/5, quran://bookmarks
    var shortcutHandled by remember { mutableStateOf(false) }
    LaunchedEffect(startUri, segments, last) {
        if (shortcutHandled || startUri == null || segments == null) return@LaunchedEffect
        shortcutHandled = true
        when {
            startUri.contains("continue") -> last?.let { screen = Screen.Reader(it.juzz, it.page) }
            startUri.contains("juzz/") -> startUri.substringAfterLast('/').toIntOrNull()?.let {
                screen = Screen.Reader(it, 0)
            }
            startUri.contains("bookmarks") -> screen = Screen.Bookmarks
            startUri.contains("progress") -> screen = Screen.Progress
        }
    }

    fun resumeAt(juzz: Int) {
        scope.launch {
            val page = prefs.pageFor(juzz)
            screen = Screen.Reader(juzz, page)
        }
    }

    QuranTheme(
        lang = lang,
        onPickLanguage = { picked -> scope.launch { prefs.setLang(picked) } }
    ) {
        Surface(
            modifier = Modifier.fillMaxSize(),
            color = MaterialTheme.colorScheme.background
        ) {
            when (val s = screen) {
                Screen.Home -> {
                    val ready = available
                    val index = segments
                    if (ready == null || index == null) {
                        Loading(prepared.first, prepared.second)
                    } else {
                        HomeScreen(
                            available = ready,
                            segments = index,
                            last = last,
                            bookmarkCount = bookmarks.size,
                            onOpen = { juzz -> resumeAt(juzz) },
                            onOpenAt = { juzz, page -> screen = Screen.Reader(juzz, page) },
                            onOpenBookmarks = { screen = Screen.Bookmarks },
                            onOpenProgress = { screen = Screen.Progress },
                            vertical = vertical,
                            onToggleVertical = { scope.launch { prefs.setVertical(!vertical) } }
                        )
                    }
                }

                Screen.Bookmarks -> BookmarksScreen(
                    bookmarks = bookmarks,
                    onOpen = { juzz, page -> screen = Screen.Reader(juzz, page) },
                    onDelete = { juzz, page -> scope.launch { prefs.removeBookmark(juzz, page) } },
                    onClose = { screen = Screen.Home }
                )

                Screen.Progress -> ProgressScreen(
                    stats = stats,
                    khatm = khatm,
                    totalPages = QuranIndex.total(segments ?: emptyList()),
                    onStartKhatm = { days -> scope.launch { prefs.startKhatm(days) } },
                    onResetKhatm = { scope.launch { prefs.clearKhatm() } },
                    onClose = { screen = Screen.Home }
                )

                is Screen.Reader -> {
                    val index = segments
                    if (index == null || index.isEmpty()) {
                        Loading(prepared.first, prepared.second)
                    } else {
                        ReaderScreen(
                            segments = index,
                            startJuzz = s.juzz,
                            startPage = s.startPage,
                            bookmarks = bookmarks,
                            fitWidth = fitWidth,
                            onToggleFitWidth = { scope.launch { prefs.setFitWidth(!fitWidth) } },
                            vertical = vertical,
                            onToggleVertical = { scope.launch { prefs.setVertical(!vertical) } },
                            warmDim = warmDim,
                            onWarmDim = { pct -> scope.launch { prefs.setWarmDim(pct) } },
                            onBookmark = { juzz, page, note, color ->
                                scope.launch { prefs.toggleBookmark(juzz, page, note, color) }
                            },
                            onDeleteBookmark = { juzz, page ->
                                scope.launch { prefs.removeBookmark(juzz, page) }
                            },
                            onPosition = { juzz, page ->
                                scope.launch {
                                    prefs.savePosition(juzz, page)
                                    prefs.markFurthest(QuranIndex.globalOf(index, juzz, page))
                                }
                            },
                            onOpenBookmarks = { screen = Screen.Bookmarks },
                            onOpenProgress = { screen = Screen.Progress },
                            onRead = { millis -> scope.launch { prefs.addReadingMillis(millis) } },
                            onClose = { screen = Screen.Home }
                        )
                    }
                }
            }
        }
    }

    BackHandler(enabled = screen != Screen.Home) { screen = Screen.Home }
}

@Composable
private fun Loading(done: Int = 0, total: Int = 0) {
    val s = LocalStrings.current
    Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
        Column(horizontalAlignment = Alignment.CenterHorizontally) {
            CircularProgressIndicator()
            if (total > 0) {
                androidx.compose.foundation.layout.Spacer(Modifier.size(14.dp))
                Text(
                    text = s.preparing + " — " + done + " / " + total,
                    fontSize = 13.sp,
                    color = MaterialTheme.colorScheme.onSurfaceVariant
                )
            }
        }
    }
}
