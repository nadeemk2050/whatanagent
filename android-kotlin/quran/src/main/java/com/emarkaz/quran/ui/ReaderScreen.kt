package com.emarkaz.quran.ui

import android.app.Activity
import android.graphics.Bitmap
import android.os.SystemClock
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.gestures.calculatePan
import androidx.compose.foundation.gestures.calculateZoom
import androidx.compose.foundation.gestures.detectDragGestures
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.pager.HorizontalPager
import androidx.compose.foundation.pager.VerticalPager
import androidx.compose.foundation.pager.rememberPagerState
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Bookmark
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.Menu
import androidx.compose.material.icons.filled.TravelExplore
import androidx.compose.material.icons.filled.ZoomOutMap
import androidx.compose.material.icons.outlined.BookmarkBorder
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Slider
import androidx.compose.material3.SliderDefaults
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import com.emarkaz.quran.data.Bookmark
import com.emarkaz.quran.data.Library
import com.emarkaz.quran.data.QuranIndex
import com.emarkaz.quran.data.Segment
import com.emarkaz.quran.pdf.DocManager
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.util.Locale

/**
 * The whole mushaf as one continuous book, with:
 *  - pinch / double-tap zoom and a reset pill,
 *  - fit-page or fit-width reading,
 *  - a warm dim overlay,
 *  - Hifz mode (hide the page, tap to peek, count the peeks),
 *  - share the page as an image,
 *  - coloured bookmarks.
 */
@Composable
fun ReaderScreen(
    segments: List<Segment>,
    startJuzz: Int,
    startPage: Int,
    bookmarks: List<Bookmark>,
    fitWidth: Boolean,
    onToggleFitWidth: () -> Unit,
    vertical: Boolean,
    onToggleVertical: () -> Unit,
    warmDim: Int,
    onWarmDim: (Int) -> Unit,
    onBookmark: (juzz: Int, page: Int, note: String, color: Int) -> Unit,
    onDeleteBookmark: (juzz: Int, page: Int) -> Unit,
    onPosition: (juzz: Int, page: Int) -> Unit,
    onOpenBookmarks: () -> Unit,
    onOpenProgress: () -> Unit,
    onRead: (millis: Long) -> Unit,
    onClose: () -> Unit
) {
    val context = LocalContext.current
    val view = LocalView.current
    val docs = remember { DocManager(context) }

    DisposableEffect(Unit) {
        onDispose { docs.closeAll() }
    }

    // Keep the screen awake and give the mushaf the whole display.
    DisposableEffect(Unit) {
        view.keepScreenOn = true
        val window = (context as? Activity)?.window
        val controller = window?.let { WindowCompat.getInsetsController(it, view) }
        controller?.systemBarsBehavior =
            WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
        controller?.hide(WindowInsetsCompat.Type.systemBars())
        onDispose {
            view.keepScreenOn = false
            controller?.show(WindowInsetsCompat.Type.systemBars())
        }
    }

    // Reading minutes: one tick every 20 seconds while the reader is open.
    LaunchedEffect(Unit) {
        var last = SystemClock.elapsedRealtime()
        while (true) {
            delay(20_000)
            val now = SystemClock.elapsedRealtime()
            onRead(now - last)
            last = now
        }
    }

    Box(
        modifier = Modifier
            .fillMaxSize()
            .background(Color(0xFF10161A))
    ) {
        key(segments) {
            ReaderPager(
                segments = segments,
                startJuzz = startJuzz,
                startPage = startPage,
                bookmarks = bookmarks,
                fitWidth = fitWidth,
                onToggleFitWidth = onToggleFitWidth,
                vertical = vertical,
                onToggleVertical = onToggleVertical,
                warmDim = warmDim,
                onWarmDim = onWarmDim,
                docs = docs,
                onBookmark = onBookmark,
                onDeleteBookmark = onDeleteBookmark,
                onPosition = onPosition,
                onOpenBookmarks = onOpenBookmarks,
                onOpenProgress = onOpenProgress,
                onClose = onClose
            )
        }
    }
}

@Composable
private fun ReaderPager(
    segments: List<Segment>,
    startJuzz: Int,
    startPage: Int,
    bookmarks: List<Bookmark>,
    fitWidth: Boolean,
    onToggleFitWidth: () -> Unit,
    vertical: Boolean,
    onToggleVertical: () -> Unit,
    warmDim: Int,
    onWarmDim: (Int) -> Unit,
    docs: DocManager,
    onBookmark: (juzz: Int, page: Int, note: String, color: Int) -> Unit,
    onDeleteBookmark: (juzz: Int, page: Int) -> Unit,
    onPosition: (juzz: Int, page: Int) -> Unit,
    onOpenBookmarks: () -> Unit,
    onOpenProgress: () -> Unit,
    onClose: () -> Unit
) {
    val context = LocalContext.current
    val s = LocalStrings.current
    val x = LocalExtra.current
    val total = QuranIndex.total(segments)
    val pager = rememberPagerState(
        initialPage = QuranIndex.globalOf(segments, startJuzz, startPage)
    ) { total }

    val scope = rememberCoroutineScope()
    var showBars by remember { mutableStateOf(true) }
    var menuOpen by remember { mutableStateOf(false) }
    var goToOpen by remember { mutableStateOf(false) }
    var zoom by remember { mutableFloatStateOf(1f) }
    var pan by remember { mutableStateOf(Offset.Zero) }
    var noteTarget by remember { mutableStateOf<Pair<Int, Int>?>(null) }
    var noteText by remember { mutableStateOf("") }
    var noteColor by remember { mutableIntStateOf(0) }
    var hifz by remember { mutableStateOf(false) }
    var revealed by remember { mutableStateOf(false) }
    var reveals by remember { mutableIntStateOf(0) }

    val globalPage = pager.currentPage
    val (juzzNo, localPage) = QuranIndex.locate(segments, globalPage)
    val juzz = Library.byNumber(juzzNo)
    val juzzPages = QuranIndex.countOf(segments, juzzNo)
    val current = bookmarks.firstOrNull { it.juzz == juzzNo && it.page == localPage }
    val bookmarked = current != null

    LaunchedEffect(pager.settledPage) {
        val (j, p) = QuranIndex.locate(segments, pager.settledPage)
        onPosition(j, p)
    }

    LaunchedEffect(globalPage) {
        if (zoom > 1.01f) {
            zoom = 1f
            pan = Offset.Zero
        }
    }

    LaunchedEffect(revealed) {
        if (revealed) {
            delay(5_000)
            revealed = false
        }
    }

    fun goNext() {
        if (pager.currentPage < total - 1) {
            scope.launch { pager.animateScrollToPage(pager.currentPage + 1) }
        }
    }

    fun goPrev() {
        if (pager.currentPage > 0) {
            scope.launch { pager.animateScrollToPage(pager.currentPage - 1) }
        }
    }

    fun share() {
        scope.launch {
            val doc = docs.get(juzzNo) ?: return@launch
            val bitmap = doc.page(localPage, 1400, 2200) ?: return@launch
            runCatching {
                sharePageImage(
                    context,
                    bitmap,
                    s.juzzTitle(juzzNo) + " · " + s.pageOf(localPage + 1)
                )
            }
        }
    }

    BoxWithConstraints(
        modifier = Modifier
            .fillMaxSize()
            .pointerInput(segments, vertical) {
                detectTapGestures(
                    onDoubleTap = {
                        if (zoom > 1.01f) {
                            zoom = 1f
                            pan = Offset.Zero
                        } else {
                            zoom = 2.2f
                        }
                    },
                    onTap = { pos ->
                        if (vertical) {
                            showBars = !showBars
                        } else {
                            val w = size.width.toFloat()
                            when {
                                pos.x < w * 0.32f -> goNext()
                                pos.x > w * 0.68f -> goPrev()
                                else -> showBars = !showBars
                            }
                        }
                    }
                )
            }
            .pointerInput(Unit) {
                awaitEachGesture {
                    awaitFirstDown(requireUnconsumed = false)
                    while (true) {
                        val event = awaitPointerEvent()
                        if (event.changes.none { it.pressed }) break
                        if (event.changes.size >= 2) {
                            val zoomChange = event.calculateZoom()
                            val panChange = event.calculatePan()
                            if (zoomChange != 1f || panChange != Offset.Zero) {
                                val next = (zoom * zoomChange).coerceIn(1f, 5f)
                                zoom = next
                                pan = if (next <= 1.01f) Offset.Zero else pan + panChange
                                event.changes.forEach { it.consume() }
                            }
                        }
                    }
                }
            }
            .pointerInput(zoom > 1.01f) {
                if (zoom > 1.01f) {
                    detectDragGestures { change, drag ->
                        change.consume()
                        pan += drag
                    }
                }
            }
    ) {
        val density = LocalDensity.current
        val viewportW = with(density) { maxWidth.toPx() }.toInt()
        val viewportH = with(density) { maxHeight.toPx() }.toInt()

        val pageContent: @Composable (Int) -> Unit = { index ->
            val (pageJuzz, pageLocal) = QuranIndex.locate(segments, index)
            var failed by remember(index) { mutableStateOf(false) }
            val bitmap by produceState<Bitmap?>(null, index, viewportW, viewportH, fitWidth) {
                val bmp = withContext(Dispatchers.Default) {
                    val doc = docs.get(pageJuzz)
                    if (doc == null) null else doc.page(
                        pageLocal,
                        viewportW,
                        if (fitWidth) 20_000 else viewportH
                    )
                }
                failed = bmp == null
                value = bmp
            }

            Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
                val bmp = bitmap
                when {
                    bmp != null && fitWidth -> {
                        Image(
                            bitmap = bmp.asImageBitmap(),
                            contentDescription = s.pageOf(pageLocal + 1),
                            contentScale = ContentScale.FillWidth,
                            modifier = Modifier
                                .fillMaxWidth()
                                .verticalScroll(rememberScrollState())
                                .graphicsLayer(
                                    scaleX = zoom,
                                    scaleY = zoom,
                                    translationX = pan.x,
                                    translationY = pan.y
                                )
                        )
                    }

                    bmp != null -> {
                        Image(
                            bitmap = bmp.asImageBitmap(),
                            contentDescription = s.pageOf(pageLocal + 1),
                            contentScale = ContentScale.Fit,
                            modifier = Modifier
                                .fillMaxSize()
                                .graphicsLayer(
                                    scaleX = zoom,
                                    scaleY = zoom,
                                    translationX = pan.x,
                                    translationY = pan.y
                                )
                        )
                    }

                    failed -> Text(
                        text = s.couldNotOpen,
                        color = Color(0xFFE8C7C0),
                        fontSize = 13.sp
                    )

                    else -> CircularProgressIndicator(
                        color = Color(0xFFE6E0D2),
                        strokeWidth = 2.dp
                    )
                }
            }
        }

        // A mushaf is always read right to left, whatever language the UI is in.
        val isLtr = LocalLayoutDirection.current == LayoutDirection.Ltr

        if (vertical) {
            VerticalPager(
                state = pager,
                userScrollEnabled = zoom <= 1.01f,
                beyondViewportPageCount = 1,
                modifier = Modifier.fillMaxSize()
            ) { index ->
                pageContent(index)
            }
        } else {
            HorizontalPager(
                state = pager,
                userScrollEnabled = zoom <= 1.01f,
                beyondViewportPageCount = 1,
                reverseLayout = isLtr,
                modifier = Modifier.fillMaxSize()
            ) { index ->
                pageContent(index)
            }
        }

        if (warmDim > 0) {
            Box(
                Modifier
                    .fillMaxSize()
                    .background(Color(0xFFFF9800).copy(alpha = warmDim / 100f * 0.55f))
            )
        }

        if (hifz && !revealed) {
            Box(
                modifier = Modifier
                    .fillMaxSize()
                    .background(Color(0xFF0B0F12))
                    .pointerInput(revealed) {
                        detectTapGestures(
                            onTap = {
                                revealed = true
                                reveals++
                            }
                        )
                    },
                contentAlignment = Alignment.Center
            ) {
                Column(horizontalAlignment = Alignment.CenterHorizontally) {
                    Text(text = x.tapToReveal, color = Color.White, fontSize = 15.sp)
                    Spacer(Modifier.height(6.dp))
                    Text(
                        text = x.revealed + " " + reveals,
                        color = Color.White.copy(alpha = 0.6f),
                        fontSize = 12.sp
                    )
                }
            }
        }

        if (showBars) {
            Row(
                modifier = Modifier
                    .align(Alignment.TopCenter)
                    .fillMaxWidth()
                    .background(Color.Black.copy(alpha = 0.66f))
                    .statusBarsPadding()
                    .padding(horizontal = 4.dp, vertical = 2.dp),
                verticalAlignment = Alignment.CenterVertically
            ) {
                IconButton(onClick = onClose) {
                    Icon(Icons.Filled.Close, contentDescription = s.close, tint = Color.White)
                }
                Column(Modifier.weight(1f)) {
                    Text(
                        text = s.juzzTitle(juzzNo),
                        color = Color.White,
                        fontSize = 15.sp,
                        fontWeight = FontWeight.Bold
                    )
                    Text(
                        text = juzz?.opener ?: "",
                        color = Color.White.copy(alpha = 0.75f),
                        fontSize = 12.sp
                    )
                }
                Text(
                    text = "\u200E" + (localPage + 1) + " / " + juzzPages,
                    color = Color.White.copy(alpha = 0.8f),
                    fontSize = 12.sp,
                    modifier = Modifier.padding(end = 4.dp)
                )
                IconButton(onClick = { goToOpen = true }) {
                    Icon(
                        imageVector = Icons.Filled.TravelExplore,
                        contentDescription = s.goTo,
                        tint = Color.White
                    )
                }
                IconButton(onClick = { menuOpen = true }) {
                    Icon(
                        imageVector = Icons.Filled.Menu,
                        contentDescription = s.menu,
                        tint = Color.White
                    )
                }
            }

            Column(
                modifier = Modifier
                    .align(Alignment.BottomCenter)
                    .fillMaxWidth()
                    .background(Color.Black.copy(alpha = 0.66f))
                    .navigationBarsPadding()
                    .padding(horizontal = 10.dp, vertical = 4.dp)
            ) {
                if (total > 1) {
                    Slider(
                        value = globalPage.toFloat(),
                        onValueChange = { v -> scope.launch { pager.scrollToPage(v.toInt()) } },
                        valueRange = 0f..(total - 1).toFloat(),
                        steps = 0,
                        colors = SliderDefaults.colors(
                            thumbColor = Color.White,
                            activeTrackColor = Color(0xFF8ED0DE),
                            inactiveTrackColor = Color.White.copy(alpha = 0.3f)
                        )
                    )
                }
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.SpaceBetween,
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    TextButton(onClick = ::goPrev, enabled = globalPage > 0) {
                        Text(
                            text = s.previous,
                            color = if (globalPage > 0) Color.White else Color.White.copy(alpha = 0.35f)
                        )
                    }

                    Box(
                        modifier = Modifier
                            .size(44.dp)
                            .pointerInput(juzzNo, localPage, bookmarked) {
                                detectTapGestures(
                                    onTap = { onBookmark(juzzNo, localPage, "", 0) },
                                    onLongPress = {
                                        noteTarget = juzzNo to localPage
                                        noteText = current?.note ?: ""
                                        noteColor = current?.color ?: 0
                                    }
                                )
                            },
                        contentAlignment = Alignment.Center
                    ) {
                        Icon(
                            imageVector = if (bookmarked) Icons.Filled.Bookmark else Icons.Outlined.BookmarkBorder,
                            contentDescription = if (bookmarked) s.removeBookmark else s.addBookmark,
                            tint = if (bookmarked) {
                                bookmarkColor(current?.color ?: 0) ?: Color(0xFFF0C476)
                            } else {
                                Color.White
                            }
                        )
                    }

                    TextButton(onClick = ::goNext, enabled = globalPage < total - 1) {
                        Text(
                            text = s.next,
                            color = if (globalPage < total - 1) Color.White else Color.White.copy(alpha = 0.35f)
                        )
                    }
                }
            }
        }

        if (zoom > 1.01f) {
            Row(
                modifier = Modifier
                    .align(Alignment.BottomCenter)
                    .padding(bottom = if (showBars) 112.dp else 26.dp)
                    .clip(RoundedCornerShape(50))
                    .background(Color.Black.copy(alpha = 0.76f))
                    .clickable {
                        zoom = 1f
                        pan = Offset.Zero
                    }
                    .padding(horizontal = 14.dp, vertical = 9.dp),
                verticalAlignment = Alignment.CenterVertically
            ) {
                Icon(
                    imageVector = Icons.Filled.ZoomOutMap,
                    contentDescription = null,
                    tint = Color.White,
                    modifier = Modifier.size(18.dp)
                )
                Spacer(Modifier.width(8.dp))
                Text(
                    text = s.originalSize + " · " +
                        String.format(Locale.US, "%.1f", zoom) + "×",
                    color = Color.White,
                    fontSize = 12.sp
                )
            }
        }

        AppMenu(
            expanded = menuOpen,
            bookmarkCount = bookmarks.size,
            showShelf = true,
            onDismiss = { menuOpen = false },
            onOpenBookmarks = {
                menuOpen = false
                onOpenBookmarks()
            },
            onOpenShelf = {
                menuOpen = false
                onClose()
            },
            onOpenProgress = {
                menuOpen = false
                onOpenProgress()
            },
            readerActions = ReaderActions(
                onShare = {
                    menuOpen = false
                    share()
                },
                fitWidth = fitWidth,
                onToggleFitWidth = onToggleFitWidth,
                vertical = vertical,
                onToggleVertical = onToggleVertical,
                warmDim = warmDim,
                onWarmDim = onWarmDim,
                hifz = hifz,
                onToggleHifz = {
                    menuOpen = false
                    hifz = !hifz
                    revealed = false
                }
            )
        )

        if (goToOpen) {
            GoToDialog(
                currentJuzz = juzzNo,
                segments = segments,
                onDismiss = { goToOpen = false },
                onGo = { targetJuzz, targetPage ->
                    val target = QuranIndex.globalOf(segments, targetJuzz, targetPage)
                    scope.launch { pager.scrollToPage(target) }
                }
            )
        }
    }

    val target = noteTarget
    if (target != null) {
        AlertDialog(
            onDismissRequest = { noteTarget = null },
            title = { Text(s.noteTitle) },
            text = {
                Column {
                    OutlinedTextField(
                        value = noteText,
                        onValueChange = { noteText = it },
                        label = { Text(s.noteLabel) },
                        singleLine = false,
                        maxLines = 4
                    )
                    Spacer(Modifier.height(12.dp))
                    Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                        (0..5).forEach { c ->
                            val fill = if (c == 0) Color.Transparent else bookmarkColor(c)!!
                            Box(
                                modifier = Modifier
                                    .size(30.dp)
                                    .clip(CircleShape)
                                    .background(if (c == 0) MaterialTheme.colorScheme.surfaceVariant else fill)
                                    .border(
                                        width = if (noteColor == c) 3.dp else 1.dp,
                                        color = if (noteColor == c) Color(0xFF0F4C5C) else Color(0x66000000),
                                        shape = CircleShape
                                    )
                                    .clickable { noteColor = c },
                                contentAlignment = Alignment.Center
                            ) {
                                if (c == 0) {
                                    Text("×", fontSize = 13.sp, color = Color(0xFF7A8A90))
                                }
                            }
                        }
                    }
                }
            },
            confirmButton = {
                TextButton(onClick = {
                    val text = noteText.trim()
                    val color = noteColor
                    noteTarget = null
                    noteText = ""
                    if (text.isEmpty() && color == 0) {
                        onDeleteBookmark(target.first, target.second)
                    } else {
                        onBookmark(target.first, target.second, text, color)
                    }
                }) { Text(s.save) }
            },
            dismissButton = {
                TextButton(onClick = { noteTarget = null; noteText = "" }) { Text(s.cancel) }
            }
        )
    }
}

fun bookmarkColor(index: Int): Color? = when (index) {
    1 -> Color(0xFFF0C476)
    2 -> Color(0xFF7FD3AC)
    3 -> Color(0xFF8ED0DE)
    4 -> Color(0xFFE8A0A0)
    5 -> Color(0xFFB9A6E0)
    else -> null
}
