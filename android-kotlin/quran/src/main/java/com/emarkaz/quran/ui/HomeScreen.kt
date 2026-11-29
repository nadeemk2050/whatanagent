package com.emarkaz.quran.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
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
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.MenuBook
import androidx.compose.material.icons.filled.Bookmark
import androidx.compose.material.icons.filled.ChevronLeft
import androidx.compose.material.icons.filled.Menu
import androidx.compose.material.icons.filled.TravelExplore
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.emarkaz.quran.data.BuildInfo
import com.emarkaz.quran.data.Juzz
import com.emarkaz.quran.data.LastRead
import com.emarkaz.quran.data.Library
import com.emarkaz.quran.data.Segment

@Composable
fun HomeScreen(
    available: Set<Int>,
    segments: List<Segment>,
    last: LastRead?,
    bookmarkCount: Int,
    onOpen: (Int) -> Unit,
    onOpenAt: (juzz: Int, page: Int) -> Unit,
    onOpenBookmarks: () -> Unit,
    onOpenProgress: () -> Unit,
    vertical: Boolean = false,
    onToggleVertical: () -> Unit = {}
) {
    var menuOpen by remember { mutableStateOf(false) }
    var goToOpen by remember { mutableStateOf(false) }
    val s = LocalStrings.current

    Box(Modifier.fillMaxSize()) {
        Column(
            modifier = Modifier
                .fillMaxSize()
                .statusBarsPadding()
                .navigationBarsPadding()
        ) {
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(start = 4.dp, end = 16.dp, top = 6.dp, bottom = 6.dp),
                verticalAlignment = Alignment.CenterVertically
            ) {
                IconButton(onClick = { menuOpen = true }) {
                    Icon(
                        imageVector = Icons.Filled.Menu,
                        contentDescription = s.menu,
                        tint = MaterialTheme.colorScheme.onBackground
                    )
                }
                Column(modifier = Modifier.weight(1f)) {
                    Text(
                        text = s.appName,
                        fontSize = 23.sp,
                        fontWeight = FontWeight.Bold,
                        color = MaterialTheme.colorScheme.onBackground
                    )
                    Text(
                        text = s.tagline +
                            if (BuildInfo.label().isEmpty()) "" else " · " + BuildInfo.label(),
                        fontSize = 12.sp,
                        color = MaterialTheme.colorScheme.onSurfaceVariant
                    )
                }
                Row(verticalAlignment = Alignment.CenterVertically) {
                    IconButton(onClick = { goToOpen = true }) {
                        Icon(
                            imageVector = Icons.Filled.TravelExplore,
                            contentDescription = s.goTo,
                            tint = MaterialTheme.colorScheme.onBackground
                        )
                    }
                    Text(
                        text = if (bookmarkCount > 0) bookmarkCount.toString() else "",
                        fontSize = 13.sp,
                        fontWeight = FontWeight.Bold,
                        color = MaterialTheme.colorScheme.primary
                    )
                    IconButton(onClick = onOpenBookmarks) {
                        Icon(
                            imageVector = Icons.Filled.Bookmark,
                            contentDescription = s.bookmarks,
                            tint = MaterialTheme.colorScheme.primary
                        )
                    }
                }
            }

            if (last != null && available.contains(last.juzz)) {
                ContinueCard(last = last, onOpen = onOpen)
            }

            LazyVerticalGrid(
                columns = GridCells.Adaptive(minSize = 102.dp),
                contentPadding = PaddingValues(start = 16.dp, end = 16.dp, top = 8.dp, bottom = 24.dp),
                horizontalArrangement = Arrangement.spacedBy(12.dp),
                verticalArrangement = Arrangement.spacedBy(12.dp),
                modifier = Modifier.fillMaxSize()
            ) {
                items(Library.all, key = { it.number }) { juzz ->
                    JuzzTile(
                        juzz = juzz,
                        enabled = available.contains(juzz.number),
                        onClick = { onOpen(juzz.number) }
                    )
                }
            }
        }

        AppMenu(
            expanded = menuOpen,
            bookmarkCount = bookmarkCount,
            showShelf = false,
            onDismiss = { menuOpen = false },
            onOpenBookmarks = {
                menuOpen = false
                onOpenBookmarks()
            },
            onOpenShelf = { menuOpen = false },
            onOpenProgress = {
                menuOpen = false
                onOpenProgress()
            },
            shelfVertical = vertical,
            onShelfVertical = onToggleVertical
        )

        if (goToOpen) {
            GoToDialog(
                currentJuzz = last?.juzz ?: 1,
                segments = segments,
                onDismiss = { goToOpen = false },
                onGo = onOpenAt
            )
        }
    }
}

@Composable
private fun ContinueCard(last: LastRead, onOpen: (Int) -> Unit) {
    val juzz = Library.byNumber(last.juzz) ?: return
    val s = LocalStrings.current
    Card(
        modifier = Modifier
            .fillMaxWidth()
            .padding(horizontal = 16.dp, vertical = 4.dp)
            .clickable { onOpen(last.juzz) },
        shape = RoundedCornerShape(16.dp),
        colors = CardDefaults.cardColors(
            containerColor = MaterialTheme.colorScheme.primaryContainer
        )
    ) {
        Row(
            modifier = Modifier.padding(horizontal = 16.dp, vertical = 14.dp),
            verticalAlignment = Alignment.CenterVertically
        ) {
            Icon(
                imageVector = Icons.AutoMirrored.Filled.MenuBook,
                contentDescription = null,
                tint = MaterialTheme.colorScheme.onPrimaryContainer
            )
            Spacer(Modifier.width(14.dp))
            Column(Modifier.weight(1f)) {
                Text(
                    text = s.continueReading,
                    fontSize = 15.sp,
                    fontWeight = FontWeight.SemiBold,
                    color = MaterialTheme.colorScheme.onPrimaryContainer
                )
                Text(
                    text = s.continueDetail(last.juzz, juzz.opener, last.page + 1),
                    fontSize = 12.sp,
                    color = MaterialTheme.colorScheme.onPrimaryContainer
                )
            }
            Icon(
                imageVector = Icons.Filled.ChevronLeft,
                contentDescription = null,
                tint = MaterialTheme.colorScheme.onPrimaryContainer
            )
        }
    }
}

/**
 * A Juzz on the shelf: the number in a disc, with the opening words underneath.
 * (A cover-image version was tried and reverted — several of the PDFs have no
 * cover page, so the shelf showed raw mushaf text instead of a title.)
 */
@Composable
private fun JuzzTile(juzz: Juzz, enabled: Boolean, onClick: () -> Unit) {
    val s = LocalStrings.current
    val container = if (enabled) {
        MaterialTheme.colorScheme.surface
    } else {
        MaterialTheme.colorScheme.surfaceVariant
    }
    val alpha = if (enabled) 1f else 0.55f

    Card(
        modifier = Modifier
            .fillMaxWidth()
            .height(112.dp)
            .then(if (enabled) Modifier.clickable(onClick = onClick) else Modifier),
        shape = RoundedCornerShape(14.dp),
        colors = CardDefaults.cardColors(containerColor = container)
    ) {
        Column(
            modifier = Modifier
                .fillMaxSize()
                .padding(8.dp),
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.Center
        ) {
            Box(
                modifier = Modifier
                    .size(38.dp)
                    .background(
                        if (enabled) MaterialTheme.colorScheme.primary else Color(0xFFB9B2A3),
                        CircleShape
                    ),
                contentAlignment = Alignment.Center
            ) {
                Text(
                    text = juzz.number.toString(),
                    color = MaterialTheme.colorScheme.onPrimary,
                    fontSize = 15.sp,
                    fontWeight = FontWeight.Bold
                )
            }
            Spacer(Modifier.height(6.dp))
            Text(
                text = juzz.opener,
                fontSize = 14.sp,
                fontWeight = FontWeight.SemiBold,
                maxLines = 1,
                textAlign = TextAlign.Center,
                color = MaterialTheme.colorScheme.onSurface.copy(alpha = alpha)
            )
            if (!enabled) {
                Text(
                    text = s.notAvailable,
                    fontSize = 10.sp,
                    color = MaterialTheme.colorScheme.onSurfaceVariant
                )
            }
        }
    }
}
