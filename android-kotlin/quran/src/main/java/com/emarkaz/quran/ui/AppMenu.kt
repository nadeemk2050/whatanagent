package com.emarkaz.quran.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.MenuBook
import androidx.compose.material.icons.filled.AspectRatio
import androidx.compose.material.icons.filled.BarChart
import androidx.compose.material.icons.filled.Bookmark
import androidx.compose.material.icons.filled.Brightness4
import androidx.compose.material.icons.filled.Language
import androidx.compose.material.icons.filled.Share
import androidx.compose.material.icons.filled.SwapVert
import androidx.compose.material.icons.filled.VisibilityOff
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.RadioButton
import androidx.compose.material3.Slider
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.emarkaz.quran.data.AppLang
import com.emarkaz.quran.data.BuildInfo

/** Reader-only menu actions; null on the shelf. */
class ReaderActions(
    val onShare: () -> Unit,
    val fitWidth: Boolean,
    val onToggleFitWidth: () -> Unit,
    val vertical: Boolean,
    val onToggleVertical: () -> Unit,
    val warmDim: Int,
    val onWarmDim: (Int) -> Unit,
    val hifz: Boolean,
    val onToggleHifz: () -> Unit
)

/**
 * The drop-down under the three-line button. It is anchored to the top of the
 * screen (it never becomes a side drawer) and a tap anywhere outside closes it.
 * It also holds the language picker, which is remembered across launches.
 */
@Composable
fun BoxScope.AppMenu(
    expanded: Boolean,
    bookmarkCount: Int,
    showShelf: Boolean,
    onDismiss: () -> Unit,
    onOpenBookmarks: () -> Unit,
    onOpenShelf: () -> Unit,
    onOpenProgress: () -> Unit,
    readerActions: ReaderActions? = null,
    shelfVertical: Boolean = false,
    onShelfVertical: (() -> Unit)? = null
) {
    val s = LocalStrings.current
    val x = LocalExtra.current
    val lang = LocalAppLang.current
    val setLang = LocalSetLanguage.current
    var langOpen by remember { mutableStateOf(false) }
    var dimOpen by remember { mutableStateOf(false) }

    if (expanded) {
        Box(
            modifier = Modifier
                .matchParentSize()
                .background(Color.Black.copy(alpha = 0.34f))
                .clickable(
                    interactionSource = remember { MutableInteractionSource() },
                    indication = null,
                    onClick = onDismiss
                )
        )

        Card(
            modifier = Modifier
                .align(Alignment.TopStart)
                .statusBarsPadding()
                .padding(top = 58.dp, start = 10.dp, end = 10.dp)
                .width(300.dp),
            shape = RoundedCornerShape(16.dp),
            colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface)
        ) {
            Column(
                Modifier
                    .padding(8.dp)
                    .verticalScroll(rememberScrollState())
            ) {
                Text(
                    text = s.menu,
                    fontSize = 11.sp,
                    fontWeight = FontWeight.Bold,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                    modifier = Modifier.padding(start = 12.dp, top = 6.dp, bottom = 6.dp)
                )
                MenuRow(
                    icon = Icons.Filled.Bookmark,
                    label = s.showBookmarksCount(bookmarkCount),
                    onClick = onOpenBookmarks
                )
                if (showShelf) {
                    MenuRow(
                        icon = Icons.AutoMirrored.Filled.MenuBook,
                        label = s.goToShelf,
                        onClick = onOpenShelf
                    )
                }
                MenuRow(
                    icon = Icons.Filled.BarChart,
                    label = x.progress,
                    onClick = onOpenProgress
                )

                if (readerActions != null) {
                    MenuRow(
                        icon = Icons.Filled.Share,
                        label = x.sharePage,
                        onClick = readerActions.onShare
                    )
                    MenuRow(
                        icon = Icons.Filled.AspectRatio,
                        label = x.fitWidth + if (readerActions.fitWidth) "  ✓" else "",
                        onClick = readerActions.onToggleFitWidth
                    )
                    MenuRow(
                        icon = Icons.Filled.SwapVert,
                        label = x.vertical + if (readerActions.vertical) "  ✓" else "",
                        onClick = readerActions.onToggleVertical
                    )
                    MenuRow(
                        icon = Icons.Filled.VisibilityOff,
                        label = x.hifz + if (readerActions.hifz) "  ✓" else "",
                        onClick = readerActions.onToggleHifz
                    )
                    MenuRow(
                        icon = Icons.Filled.Brightness4,
                        label = x.warmDim + if (readerActions.warmDim > 0) "  " + readerActions.warmDim + "%" else "",
                        onClick = {
                            onDismiss()
                            dimOpen = true
                        }
                    )
                }

                if (readerActions == null && onShelfVertical != null) {
                    MenuRow(
                        icon = Icons.Filled.SwapVert,
                        label = x.vertical + if (shelfVertical) "  ✓" else "",
                        onClick = {
                            onDismiss()
                            onShelfVertical()
                        }
                    )
                }

                MenuRow(
                    icon = Icons.Filled.Language,
                    label = s.setLanguage + " · " + lang.label,
                    onClick = {
                        onDismiss()
                        langOpen = true
                    }
                )

                if (BuildInfo.label().isNotEmpty()) {
                    Text(
                        text = BuildInfo.label(),
                        fontSize = 11.sp,
                        color = MaterialTheme.colorScheme.onSurfaceVariant.copy(alpha = 0.75f),
                        modifier = Modifier.padding(start = 12.dp, top = 4.dp, bottom = 8.dp)
                    )
                }
            }
        }
    }

    if (langOpen) {
        AlertDialog(
            onDismissRequest = { langOpen = false },
            title = { Text(s.chooseLanguage) },
            text = {
                Column(Modifier.verticalScroll(rememberScrollState())) {
                    AppLang.entries.forEach { option ->
                        Row(
                            modifier = Modifier
                                .fillMaxWidth()
                                .clip(RoundedCornerShape(8.dp))
                                .clickable {
                                    setLang(option)
                                    langOpen = false
                                }
                                .padding(vertical = 4.dp),
                            verticalAlignment = Alignment.CenterVertically
                        ) {
                            RadioButton(
                                selected = option == lang,
                                onClick = {
                                    setLang(option)
                                    langOpen = false
                                }
                            )
                            Spacer(Modifier.width(6.dp))
                            Text(
                                text = option.label,
                                fontSize = 15.sp,
                                color = MaterialTheme.colorScheme.onSurface
                            )
                        }
                    }
                }
            },
            confirmButton = {
                TextButton(onClick = { langOpen = false }) { Text(s.close) }
            }
        )
    }

    if (dimOpen && readerActions != null) {
        AlertDialog(
            onDismissRequest = { dimOpen = false },
            title = { Text(x.warmDim + " · " + readerActions.warmDim + "%") },
            text = {
                Slider(
                    value = readerActions.warmDim.toFloat(),
                    onValueChange = { readerActions.onWarmDim(it.toInt()) },
                    valueRange = 0f..60f
                )
            },
            confirmButton = {
                TextButton(onClick = { dimOpen = false }) { Text(s.close) }
            }
        )
    }
}

@Composable
private fun MenuRow(icon: ImageVector, label: String, onClick: () -> Unit) {
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(10.dp))
            .clickable(onClick = onClick)
            .padding(horizontal = 12.dp, vertical = 13.dp),
        verticalAlignment = Alignment.CenterVertically
    ) {
        Icon(
            imageVector = icon,
            contentDescription = null,
            tint = MaterialTheme.colorScheme.primary
        )
        Spacer(Modifier.width(14.dp))
        Text(
            text = label,
            fontSize = 15.sp,
            fontWeight = FontWeight.SemiBold,
            color = MaterialTheme.colorScheme.onSurface
        )
    }
}
