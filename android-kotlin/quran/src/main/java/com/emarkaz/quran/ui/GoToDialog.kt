package com.emarkaz.quran.ui

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.items
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.MenuBook
import androidx.compose.material.icons.filled.Bookmark
import androidx.compose.material.icons.filled.ChevronLeft
import androidx.compose.material.icons.filled.Description
import androidx.compose.material.icons.filled.Numbers
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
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
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.emarkaz.quran.data.AyahIndex
import com.emarkaz.quran.data.QuranIndex
import com.emarkaz.quran.data.SURAHS
import com.emarkaz.quran.data.Segment
import com.emarkaz.quran.data.Surah
import com.emarkaz.quran.data.SurahIndex

private enum class GoMode { Options, Juzz, Surah, Ayah, Page }

/**
 * "GO TO" — jump by Juzz, Surah, Ayah or page.
 *
 * Juzz and page are exact. Surah pages come from the PDF's own outline. Ayah has
 * no index in these PDFs, so it opens the estimated page inside the right Surah.
 */
@Composable
fun GoToDialog(
    currentJuzz: Int,
    segments: List<Segment>,
    onDismiss: () -> Unit,
    onGo: (juzz: Int, page: Int) -> Unit
) {
    val s = LocalStrings.current
    val rtl = LocalAppLang.current.rtl

    var mode by remember { mutableStateOf(GoMode.Options) }
    var query by remember { mutableStateOf("") }
    var ayahSurah by remember { mutableStateOf<Surah?>(null) }
    var ayahText by remember { mutableStateOf("") }
    var pageText by remember { mutableStateOf("1") }

    val juzzPages = QuranIndex.countOf(segments, currentJuzz)

    fun go(juzz: Int, page: Int) {
        onGo(juzz, page)
        onDismiss()
    }

    AlertDialog(
        onDismissRequest = onDismiss,
        title = {
            Text(
                when (mode) {
                    GoMode.Options -> s.goTo
                    GoMode.Juzz -> s.juzzWord
                    GoMode.Surah -> s.surahWord
                    GoMode.Ayah -> if (ayahSurah == null) s.surahWord else s.ayahWord
                    GoMode.Page -> s.pageWord
                }
            )
        },
        text = {
            when (mode) {
                GoMode.Options -> Column {
                    GoOption(Icons.Filled.Numbers, s.juzzWord) { mode = GoMode.Juzz }
                    GoOption(Icons.AutoMirrored.Filled.MenuBook, s.surahWord) {
                        query = ""
                        ayahSurah = null
                        mode = GoMode.Surah
                    }
                    GoOption(Icons.Filled.Description, s.ayahWord) {
                        query = ""
                        ayahSurah = null
                        ayahText = ""
                        mode = GoMode.Ayah
                    }
                    GoOption(Icons.Filled.Bookmark, s.pageWord) { mode = GoMode.Page }
                }

                GoMode.Juzz -> LazyVerticalGrid(
                    columns = GridCells.Fixed(4),
                    contentPadding = PaddingValues(2.dp),
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                    verticalArrangement = Arrangement.spacedBy(8.dp),
                    modifier = Modifier.heightIn(max = 380.dp)
                ) {
                    items((1..30).toList()) { n ->
                        val enabled = segments.any { it.juzz == n }
                        Box(
                            modifier = Modifier
                                .size(56.dp)
                                .clip(CircleShape)
                                .then(
                                    if (enabled) Modifier.clickable { go(n, 0) } else Modifier
                                ),
                            contentAlignment = Alignment.Center
                        ) {
                            Column(horizontalAlignment = Alignment.CenterHorizontally) {
                                Text(
                                    text = n.toString(),
                                    fontSize = 15.sp,
                                    fontWeight = FontWeight.Bold,
                                    color = if (enabled) {
                                        MaterialTheme.colorScheme.primary
                                    } else {
                                        MaterialTheme.colorScheme.onSurfaceVariant.copy(alpha = 0.4f)
                                    }
                                )
                            }
                        }
                    }
                }

                GoMode.Surah -> SurahPicker(query, onQuery = { query = it }) { surah ->
                    if (surah.juzz != null && surah.page != null) go(surah.juzz, surah.page)
                }

                GoMode.Ayah -> {
                    val picked = ayahSurah
                    if (picked == null) {
                        SurahPicker(query, onQuery = { query = it }) { surah ->
                            if (surah.juzz != null) {
                                ayahSurah = surah
                                ayahText = ""
                            }
                        }
                    } else {
                        Column {
                            Text(
                                text = picked.ar + " · " + picked.en + " (" + picked.ayahs + ")",
                                fontSize = 14.sp,
                                fontWeight = FontWeight.SemiBold
                            )
                            Spacer(Modifier.size(10.dp))
                            OutlinedTextField(
                                value = ayahText,
                                onValueChange = { ayahText = it.filter(Char::isDigit).take(3) },
                                keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number),
                                label = { Text(s.ayahWord) },
                                singleLine = true
                            )
                            Spacer(Modifier.size(6.dp))
                            Text(
                                text = "1 – " + picked.ayahs,
                                fontSize = 11.sp,
                                color = MaterialTheme.colorScheme.onSurfaceVariant
                            )
                            if (!AyahIndex.ready) {
                                Text(
                                    text = s.approxNote,
                                    fontSize = 11.sp,
                                    color = MaterialTheme.colorScheme.onSurfaceVariant
                                )
                                Spacer(Modifier.size(10.dp))
                            }
                            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                TextButton(onClick = { ayahSurah = null }) {
                                    Text(if (rtl) "→" else "←")
                                }
                                TextButton(
                                    onClick = {
                                        // An empty field jumps to the start of the surah instead of
                                        // doing nothing, and an out-of-range number is clamped, so the
                                        // button always responds visibly.
                                        val parsed = ayahText.toIntOrNull() ?: 1
                                        val ayah = parsed.coerceIn(1, picked.ayahs)
                                        val exact = AyahIndex.pageFor(picked.n, ayah)
                                        val estimated = SurahIndex.estimateAyah(segments, picked, ayah)
                                        val target = exact ?: estimated
                                        if (target != null) {
                                            go(target.first, target.second)
                                        } else if (picked.juzz != null && picked.page != null) {
                                            go(picked.juzz, picked.page)
                                        }
                                    }
                                ) { Text(s.jump) }
                            }
                        }
                    }
                }

                GoMode.Page -> Column {
                    Text(
                        text = s.juzzTitle(currentJuzz) + " · 1 – " + juzzPages,
                        fontSize = 12.sp,
                        color = MaterialTheme.colorScheme.onSurfaceVariant
                    )
                    Spacer(Modifier.size(8.dp))
                    OutlinedTextField(
                        value = pageText,
                        onValueChange = { pageText = it.filter(Char::isDigit).take(4) },
                        keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number),
                        label = { Text(s.pageWord) },
                        singleLine = true
                    )
                    Spacer(Modifier.size(8.dp))
                    TextButton(
                        onClick = {
                            val p = pageText.toIntOrNull() ?: return@TextButton
                            go(currentJuzz, (p - 1).coerceIn(0, (juzzPages - 1).coerceAtLeast(0)))
                        }
                    ) { Text(s.jump) }
                }
            }
        },
        confirmButton = {
            if (mode == GoMode.Options) {
                TextButton(onClick = onDismiss) { Text(s.close) }
            } else {
                TextButton(onClick = { mode = GoMode.Options }) {
                    Text(if (rtl) "→" else "←")
                }
            }
        }
    )
}

@Composable
private fun GoOption(icon: ImageVector, label: String, onClick: () -> Unit) {
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(10.dp))
            .clickable(onClick = onClick)
            .padding(horizontal = 8.dp, vertical = 14.dp),
        verticalAlignment = Alignment.CenterVertically
    ) {
        Icon(icon, contentDescription = null, tint = MaterialTheme.colorScheme.primary)
        Spacer(Modifier.width(14.dp))
        Text(
            text = label,
            fontSize = 15.sp,
            fontWeight = FontWeight.SemiBold,
            color = MaterialTheme.colorScheme.onSurface
        )
        Spacer(Modifier.weight(1f))
        Icon(
            Icons.Filled.ChevronLeft,
            contentDescription = null,
            tint = MaterialTheme.colorScheme.onSurfaceVariant
        )
    }
}

@Composable
private fun SurahPicker(query: String, onQuery: (String) -> Unit, onPick: (Surah) -> Unit) {
    val s = LocalStrings.current
    Column {
        OutlinedTextField(
            value = query,
            onValueChange = onQuery,
            label = { Text(s.surahWord) },
            singleLine = true,
            modifier = Modifier.fillMaxWidth()
        )
        Spacer(Modifier.size(6.dp))
        val list = SurahIndex.search(query)
        LazyColumn(modifier = Modifier.heightIn(max = 340.dp)) {
            items(list, key = { it.n }) { surah ->
                val available = SurahIndex.isAvailable(surah)
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .clip(RoundedCornerShape(8.dp))
                        .then(
                            if (available) Modifier.clickable { onPick(surah) } else Modifier
                        )
                        .padding(horizontal = 8.dp, vertical = 9.dp),
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    Text(
                        text = surah.n.toString(),
                        fontSize = 11.sp,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                        modifier = Modifier.width(26.dp)
                    )
                    Column(Modifier.weight(1f)) {
                        Text(
                            text = surah.ar,
                            fontSize = 15.sp,
                            fontWeight = FontWeight.SemiBold,
                            color = MaterialTheme.colorScheme.onSurface.copy(
                                alpha = if (available) 1f else 0.45f
                            )
                        )
                        Text(
                            text = surah.en,
                            fontSize = 11.sp,
                            color = MaterialTheme.colorScheme.onSurfaceVariant
                        )
                    }
                    if (!available) {
                        Text(
                            text = s.notAvailable,
                            fontSize = 10.sp,
                            color = MaterialTheme.colorScheme.onSurfaceVariant
                        )
                    }
                }
            }
        }
    }
}
