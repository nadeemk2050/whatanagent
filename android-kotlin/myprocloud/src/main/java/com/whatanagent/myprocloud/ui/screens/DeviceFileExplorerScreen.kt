package com.whatanagent.myprocloud.ui.screens

import android.content.Intent
import android.net.Uri
import android.os.Build
import android.os.Environment
import android.provider.Settings
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.ArrowBack
import androidx.compose.material.icons.filled.AutoAwesome
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.Delete
import androidx.compose.material.icons.filled.PlayArrow
import androidx.compose.material.icons.filled.Refresh
import androidx.compose.material.icons.filled.Search
import androidx.compose.material.icons.filled.Upload
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import coil.compose.AsyncImage
import com.whatanagent.myprocloud.data.DeviceSortOrder
import com.whatanagent.myprocloud.data.LocalDeviceFile
import com.whatanagent.myprocloud.sync.DeviceScanner
import com.whatanagent.myprocloud.ui.theme.LocalMpcPalette
import com.whatanagent.myprocloud.util.FileHelpers
import com.whatanagent.myprocloud.util.ImageSimilarity
import kotlinx.coroutines.launch

@Composable
fun DeviceFileExplorerScreen(
    initialSkipWhatsApp: Boolean,
    onBack: () -> Unit,
    onUploadOneAndReplace: suspend (LocalDeviceFile) -> Boolean,
    onUploadBulkAndReplace: suspend (List<LocalDeviceFile>, onProgress: (Int, Int) -> Unit) -> Pair<Int, Int>,
    onMessage: (String) -> Unit
) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val p = LocalMpcPalette.current

    var hasAllFilesAccess by remember {
        mutableStateOf(
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) Environment.isExternalStorageManager() else true
        )
    }

    var allFiles by remember { mutableStateOf<List<LocalDeviceFile>>(emptyList()) }
    var scanning by remember { mutableStateOf(false) }
    var busyText by remember { mutableStateOf("") }
    var skipWhatsApp by remember { mutableStateOf(initialSkipWhatsApp) }
    var categoryFilter by remember { mutableStateOf("all") }
    var sortOrder by remember { mutableStateOf(DeviceSortOrder.FOLDER) }
    var searchOpen by remember { mutableStateOf(false) }
    var searchQuery by remember { mutableStateOf("") }
    val selectedIds = remember { mutableStateListOf<String>() }

    var previewFile by remember { mutableStateOf<LocalDeviceFile?>(null) }
    var pendingDeleteSingle by remember { mutableStateOf<LocalDeviceFile?>(null) }
    var pendingDeleteBulk by remember { mutableStateOf<List<LocalDeviceFile>?>(null) }

    // "Find Similar Images Like This" state
    var similarActive by remember { mutableStateOf(false) }
    var similarSeeds by remember { mutableStateOf<List<LocalDeviceFile>>(emptyList()) }
    var similarThreshold by remember { mutableStateOf(65) }
    var similarScores by remember { mutableStateOf<Map<String, Int>>(emptyMap()) }

    fun runFindSimilar(seeds: List<LocalDeviceFile>, threshold: Int = similarThreshold) {
        val imgSeeds = seeds.filter { it.category == "image" || it.mime.startsWith("image/") }
        if (imgSeeds.isEmpty()) {
            onMessage("Select at least 1 image to find similar images")
            return
        }
        scope.launch {
            similarActive = true
            similarSeeds = imgSeeds
            similarThreshold = threshold
            busyText = "Finding images like your ${imgSeeds.size} selected photo(s)..."
            val matches = ImageSimilarity.findSimilarImages(
                seeds = imgSeeds,
                candidates = allFiles,
                minScorePercent = threshold
            ) { done, total ->
                busyText = "Comparing images $done / $total..."
            }
            busyText = ""
            similarScores = matches.associate { it.file.id to it.scorePercent }
            selectedIds.clear()
            selectedIds.addAll(matches.map { it.file.id })
            onMessage("Found ${matches.size} similar image(s) (${threshold}%+ match)")
        }
    }

    fun scanNow() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            hasAllFilesAccess = Environment.isExternalStorageManager()
        }
        if (!hasAllFilesAccess) return
        scope.launch {
            scanning = true
            selectedIds.clear()
            similarActive = false
            similarScores = emptyMap()
            allFiles = DeviceScanner.scanAllDeviceFiles(skipWhatsApp = skipWhatsApp)
            scanning = false
        }
    }

    LaunchedEffect(skipWhatsApp, hasAllFilesAccess) {
        if (hasAllFilesAccess) scanNow()
    }

    val filtered = remember(allFiles, categoryFilter, sortOrder, searchQuery, similarActive, similarScores) {
        if (similarActive && similarScores.isNotEmpty()) {
            val q = searchQuery.trim().lowercase()
            return@remember allFiles
                .filter { it.id in similarScores }
                .filter { q.isEmpty() || it.name.lowercase().contains(q) || it.folder.lowercase().contains(q) }
                .sortedByDescending { similarScores[it.id] ?: 0 }
        }
        val byCat = if (categoryFilter == "all") allFiles else allFiles.filter { it.category == categoryFilter }
        val q = searchQuery.trim().lowercase()
        val base = if (q.isEmpty()) byCat else byCat.filter {
            it.name.lowercase().contains(q) ||
                it.folder.lowercase().contains(q) ||
                it.relPath.lowercase().contains(q)
        }
        when (sortOrder) {
            DeviceSortOrder.ALPHA -> base.sortedBy { it.name.lowercase() }
            DeviceSortOrder.SIZE_DESC -> base.sortedByDescending { it.size }
            DeviceSortOrder.SIZE_ASC -> base.sortedBy { it.size }
            DeviceSortOrder.FOLDER -> base.sortedWith(compareBy({ it.folder.lowercase() }, { it.name.lowercase() }))
        }
    }

    val totalBytes = remember(filtered) { filtered.sumOf { it.size } }
    val selectedFiles = remember(filtered, selectedIds.size) { filtered.filter { it.id in selectedIds } }
    val selectedImagesCount = remember(selectedFiles) {
        selectedFiles.count { it.category == "image" || it.mime.startsWith("image/") }
    }

    // Full-page bleeding preview overlay
    previewFile?.let { target ->
        FullScreenPreviewScreen(
            name = target.name,
            mime = target.mime,
            size = target.size,
            localFile = target.file,
            subtitle = target.folder,
            onClose = { previewFile = null },
            onUpload = {
                previewFile = null
                scope.launch {
                    busyText = "Uploading ${target.name}..."
                    val ok = onUploadOneAndReplace(target)
                    busyText = ""
                    if (ok) {
                        allFiles = allFiles.filterNot { it.id == target.id }
                        selectedIds.remove(target.id)
                        onMessage("Uploaded, kept thumbnail & deleted original")
                    }
                }
            },
            onDelete = {
                previewFile = null
                pendingDeleteSingle = target
            }
        )
        return
    }

    Surface(modifier = Modifier.fillMaxSize(), color = p.bg) {
        Column(modifier = Modifier.fillMaxSize()) {
            // Header with Power Search Filter Icon
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .background(p.panel)
                    .border(1.dp, p.border)
                    .padding(horizontal = 6.dp, vertical = 8.dp),
                verticalAlignment = Alignment.CenterVertically
            ) {
                IconButton(onClick = onBack) {
                    Icon(Icons.Default.ArrowBack, contentDescription = "Back", tint = p.text)
                }
                Column(modifier = Modifier.weight(1f)) {
                    Text("📂 Device File Explorer", fontSize = 15.sp, fontWeight = FontWeight.Bold, color = p.text)
                    Text(
                        "${filtered.size} files · ${FileHelpers.formatBytes(totalBytes)}",
                        fontSize = 11.sp,
                        color = p.muted
                    )
                }
                IconButton(onClick = {
                    searchOpen = !searchOpen
                    if (!searchOpen) searchQuery = ""
                }) {
                    Icon(
                        if (searchOpen) Icons.Default.Close else Icons.Default.Search,
                        contentDescription = "Search Filter",
                        tint = if (searchOpen || searchQuery.isNotBlank()) p.accent else p.text
                    )
                }
                IconButton(onClick = { scanNow() }, enabled = !scanning) {
                    Icon(Icons.Default.Refresh, contentDescription = "Rescan", tint = p.text)
                }
            }

            // Expandable Power Search Filter Field
            if (searchOpen || searchQuery.isNotBlank()) {
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .background(p.panel2)
                        .padding(horizontal = 12.dp, vertical = 8.dp),
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    OutlinedTextField(
                        value = searchQuery,
                        onValueChange = { searchQuery = it },
                        placeholder = { Text("Filter by filename, folder, .pdf, .jpg...", fontSize = 12.sp) },
                        leadingIcon = { Icon(Icons.Default.Search, contentDescription = null, modifier = Modifier.size(18.dp)) },
                        trailingIcon = {
                            if (searchQuery.isNotBlank()) {
                                IconButton(onClick = { searchQuery = "" }) {
                                    Icon(Icons.Default.Close, contentDescription = "Clear", modifier = Modifier.size(18.dp))
                                }
                            }
                        },
                        singleLine = true,
                        modifier = Modifier.fillMaxWidth()
                    )
                }
            }

            if (!hasAllFilesAccess) {
                Column(
                    modifier = Modifier
                        .fillMaxSize()
                        .padding(24.dp),
                    horizontalAlignment = Alignment.CenterHorizontally,
                    verticalArrangement = Arrangement.Center
                ) {
                    Text("📂", fontSize = 48.sp)
                    Spacer(Modifier.height(12.dp))
                    Text("Allow All Files Access", fontSize = 18.sp, fontWeight = FontWeight.Bold, color = p.text)
                    Spacer(Modifier.height(8.dp))
                    Text(
                        "To scan all images, PDFs, Word, and Excel files on your phone (while skipping WhatsApp) and replace uploaded originals with thumbnails, grant All Files Access.",
                        fontSize = 13.sp,
                        color = p.muted
                    )
                    Spacer(Modifier.height(18.dp))
                    Button(
                        onClick = {
                            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                                val intent = Intent(
                                    Settings.ACTION_MANAGE_APP_ALL_FILES_ACCESS_PERMISSION,
                                    Uri.parse("package:${context.packageName}")
                                )
                                context.startActivity(intent)
                            }
                        },
                        colors = ButtonDefaults.buttonColors(containerColor = p.accentBtn)
                    ) { Text("Grant Permission") }
                    Spacer(Modifier.height(8.dp))
                    TextButton(onClick = { scanNow() }) {
                        Text("I granted it — Scan Now")
                    }
                }
                return@Column
            }

            // Type Filter Chips
            val types = listOf(
                "all" to "All",
                "image" to "🖼️ Images",
                "pdf" to "📕 PDF",
                "doc" to "📄 Docs",
                "excel" to "📊 Excel",
                "video" to "🎬 Video",
                "audio" to "🎵 Audio",
                "other" to "📎 Other"
            )
            LazyRow(
                modifier = Modifier
                    .fillMaxWidth()
                    .background(p.surface)
                    .padding(horizontal = 12.dp, vertical = 8.dp),
                horizontalArrangement = Arrangement.spacedBy(6.dp)
            ) {
                items(types) { (key, label) ->
                    FilterChip(
                        selected = categoryFilter == key,
                        onClick = { categoryFilter = key; selectedIds.clear() },
                        label = { Text(label, fontSize = 12.sp) }
                    )
                }
            }

            // Skip WhatsApp + Sort + Select All Row
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(horizontal = 12.dp, vertical = 4.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.SpaceBetween
            ) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Checkbox(checked = skipWhatsApp, onCheckedChange = { skipWhatsApp = it })
                    Text("Skip WhatsApp", fontSize = 12.sp, fontWeight = FontWeight.SemiBold, color = p.text)
                }
                Row(horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                    var sortMenuOpen by remember { mutableStateOf(false) }
                    Box {
                        OutlinedButton(
                            onClick = { sortMenuOpen = true },
                            contentPadding = PaddingValues(horizontal = 10.dp, vertical = 4.dp),
                            modifier = Modifier.height(34.dp)
                        ) {
                            Text(sortOrder.label, fontSize = 12.sp)
                        }
                        DropdownMenu(expanded = sortMenuOpen, onDismissRequest = { sortMenuOpen = false }) {
                            DeviceSortOrder.values().forEach { s ->
                                DropdownMenuItem(
                                    text = { Text(s.label) },
                                    onClick = { sortOrder = s; sortMenuOpen = false }
                                )
                            }
                        }
                    }
                    if (filtered.isNotEmpty()) {
                        OutlinedButton(
                            onClick = {
                                if (selectedIds.size == filtered.size) selectedIds.clear()
                                else {
                                    selectedIds.clear()
                                    selectedIds.addAll(filtered.map { it.id })
                                }
                            },
                            contentPadding = PaddingValues(horizontal = 10.dp, vertical = 4.dp),
                            modifier = Modifier.height(34.dp)
                        ) {
                            Text(if (selectedIds.size == filtered.size) "Clear" else "Select All", fontSize = 12.sp)
                        }
                    }
                }
            }

            // Progress Banner
            if (scanning || busyText.isNotBlank()) {
                Text(
                    text = if (busyText.isNotBlank()) busyText else "Scanning device storage...",
                    fontSize = 12.sp,
                    color = p.accent,
                    fontWeight = FontWeight.Bold,
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(horizontal = 12.dp, vertical = 4.dp)
                        .clip(RoundedCornerShape(8.dp))
                        .background(p.accent.copy(alpha = 0.1f))
                        .padding(8.dp)
                )
            }

            // Similar Images Active Banner
            if (similarActive && similarSeeds.isNotEmpty()) {
                Column(
                    modifier = Modifier
                        .fillMaxWidth()
                        .background(p.accent.copy(alpha = 0.12f))
                        .border(1.dp, p.accent)
                        .padding(horizontal = 12.dp, vertical = 8.dp),
                    verticalArrangement = Arrangement.spacedBy(6.dp)
                ) {
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.SpaceBetween,
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        Text(
                            "✨ Similar to ${similarSeeds.size} selected photo(s) · ${similarScores.size} match(es)",
                            fontSize = 12.sp,
                            fontWeight = FontWeight.Bold,
                            color = p.text
                        )
                        TextButton(
                            onClick = {
                                similarActive = false
                                similarScores = emptyMap()
                                selectedIds.clear()
                            },
                            contentPadding = PaddingValues(horizontal = 6.dp, vertical = 0.dp)
                        ) {
                            Text("✕ Exit", fontSize = 11.sp, color = p.red, fontWeight = FontWeight.Bold)
                        }
                    }
                    Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                        listOf(80 to "Strict 80%+", 65 to "Balanced 65%+", 50 to "Broad 50%+").forEach { (th, lbl) ->
                            FilterChip(
                                selected = similarThreshold == th,
                                onClick = { runFindSimilar(similarSeeds, th) },
                                label = { Text(lbl, fontSize = 11.sp) }
                            )
                        }
                    }
                }
            }

            // Bulk Action Bar
            if (selectedFiles.isNotEmpty()) {
                val selBytes = selectedFiles.sumOf { it.size }
                Column(
                    modifier = Modifier
                        .fillMaxWidth()
                        .background(p.panel2)
                        .border(1.dp, p.accent)
                        .padding(horizontal = 12.dp, vertical = 8.dp),
                    verticalArrangement = Arrangement.spacedBy(6.dp)
                ) {
                    Text(
                        "${selectedFiles.size} selected (${FileHelpers.formatBytes(selBytes)})",
                        fontSize = 12.sp,
                        fontWeight = FontWeight.Bold,
                        color = p.text
                    )
                    Row(horizontalArrangement = Arrangement.spacedBy(6.dp), modifier = Modifier.fillMaxWidth()) {
                        if (selectedImagesCount > 0) {
                            Button(
                                onClick = { runFindSimilar(selectedFiles.toList(), similarThreshold) },
                                enabled = busyText.isBlank(),
                                colors = ButtonDefaults.buttonColors(containerColor = p.accentBtn),
                                contentPadding = PaddingValues(horizontal = 10.dp, vertical = 4.dp),
                                modifier = Modifier.height(34.dp)
                            ) {
                                Icon(Icons.Default.AutoAwesome, contentDescription = null, modifier = Modifier.size(15.dp))
                                Spacer(Modifier.width(4.dp))
                                Text("Similar", fontSize = 11.sp, fontWeight = FontWeight.Bold)
                            }
                        }
                        Button(
                            onClick = {
                                val batch = selectedFiles.toList()
                                scope.launch {
                                    busyText = "Uploading 0/${batch.size} to ProDrive..."
                                    val (okCount, delCount) = onUploadBulkAndReplace(batch) { done, total ->
                                        busyText = "Uploading $done/$total to ProDrive..."
                                    }
                                    busyText = ""
                                    val removedIds = batch.map { it.id }.toSet()
                                    allFiles = allFiles.filterNot { it.id in removedIds }
                                    selectedIds.clear()
                                    onMessage("Uploaded $okCount/${batch.size} · freed $delCount original(s)")
                                }
                            },
                            enabled = busyText.isBlank(),
                            colors = ButtonDefaults.buttonColors(containerColor = p.green),
                            contentPadding = PaddingValues(horizontal = 10.dp, vertical = 4.dp),
                            modifier = Modifier.height(34.dp)
                        ) {
                            Icon(Icons.Default.Upload, contentDescription = null, modifier = Modifier.size(15.dp))
                            Spacer(Modifier.width(4.dp))
                            Text("Upload (${selectedFiles.size})", fontSize = 11.sp, fontWeight = FontWeight.Bold)
                        }
                        Button(
                            onClick = { pendingDeleteBulk = selectedFiles.toList() },
                            enabled = busyText.isBlank(),
                            colors = ButtonDefaults.buttonColors(containerColor = p.red),
                            contentPadding = PaddingValues(horizontal = 10.dp, vertical = 4.dp),
                            modifier = Modifier.height(34.dp)
                        ) {
                            Icon(Icons.Default.Delete, contentDescription = null, modifier = Modifier.size(15.dp))
                            Spacer(Modifier.width(4.dp))
                            Text("Delete (${selectedFiles.size})", fontSize = 11.sp, fontWeight = FontWeight.Bold)
                        }
                    }
                }
            }

            // Results List (Folder-wise or Flat)
            if (filtered.isEmpty() && !scanning) {
                Box(modifier = Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
                    Text(
                        if (searchQuery.isNotBlank()) "No files match \"$searchQuery\"." else "No matching files found on device.",
                        color = p.muted,
                        fontSize = 14.sp
                    )
                }
            } else if (sortOrder == DeviceSortOrder.FOLDER && !similarActive) {
                val grouped = filtered.groupBy { it.folder }
                LazyColumn(
                    modifier = Modifier.fillMaxSize(),
                    contentPadding = PaddingValues(12.dp),
                    verticalArrangement = Arrangement.spacedBy(10.dp)
                ) {
                    grouped.forEach { (folder, items) ->
                        item(key = "hdr_$folder") {
                            val fBytes = items.sumOf { it.size }
                            Row(
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .clip(RoundedCornerShape(10.dp))
                                    .background(p.panel2)
                                    .border(1.dp, p.borderHi, RoundedCornerShape(10.dp))
                                    .padding(horizontal = 12.dp, vertical = 8.dp),
                                verticalAlignment = Alignment.CenterVertically,
                                horizontalArrangement = Arrangement.SpaceBetween
                            ) {
                                Text(
                                    "📁 $folder (${items.size} · ${FileHelpers.formatBytes(fBytes)})",
                                    fontSize = 13.sp,
                                    fontWeight = FontWeight.Bold,
                                    color = p.text,
                                    maxLines = 1,
                                    overflow = TextOverflow.Ellipsis,
                                    modifier = Modifier.weight(1f)
                                )
                                TextButton(
                                    onClick = {
                                        items.forEach { if (it.id !in selectedIds) selectedIds.add(it.id) }
                                    },
                                    contentPadding = PaddingValues(horizontal = 6.dp, vertical = 0.dp)
                                ) {
                                    Text("Select", fontSize = 11.sp)
                                }
                            }
                        }
                        items(items, key = { it.id }) { file ->
                            DeviceFileRow(
                                item = file,
                                checked = file.id in selectedIds,
                                busy = busyText.isNotBlank(),
                                matchPercent = similarScores[file.id],
                                onPreview = { previewFile = file },
                                onToggle = {
                                    if (file.id in selectedIds) selectedIds.remove(file.id)
                                    else selectedIds.add(file.id)
                                },
                                onUpload = {
                                    scope.launch {
                                        busyText = "Uploading ${file.name}..."
                                        val ok = onUploadOneAndReplace(file)
                                        busyText = ""
                                        if (ok) {
                                            allFiles = allFiles.filterNot { it.id == file.id }
                                            selectedIds.remove(file.id)
                                            onMessage("Uploaded, kept thumbnail & deleted original")
                                        }
                                    }
                                },
                                onDelete = { pendingDeleteSingle = file }
                            )
                        }
                    }
                }
            } else {
                LazyColumn(
                    modifier = Modifier.fillMaxSize(),
                    contentPadding = PaddingValues(12.dp),
                    verticalArrangement = Arrangement.spacedBy(8.dp)
                ) {
                    items(filtered, key = { it.id }) { file ->
                        DeviceFileRow(
                            item = file,
                            checked = file.id in selectedIds,
                            busy = busyText.isNotBlank(),
                            matchPercent = similarScores[file.id],
                            onPreview = { previewFile = file },
                            onToggle = {
                                if (file.id in selectedIds) selectedIds.remove(file.id)
                                else selectedIds.add(file.id)
                            },
                            onUpload = {
                                scope.launch {
                                    busyText = "Uploading ${file.name}..."
                                    val ok = onUploadOneAndReplace(file)
                                    busyText = ""
                                    if (ok) {
                                        allFiles = allFiles.filterNot { it.id == file.id }
                                        selectedIds.remove(file.id)
                                        onMessage("Uploaded, kept thumbnail & deleted original")
                                    }
                                }
                            },
                            onDelete = { pendingDeleteSingle = file }
                        )
                    }
                }
            }
        }
    }

    // Single Delete Confirmation
    pendingDeleteSingle?.let { target ->
        AlertDialog(
            onDismissRequest = { pendingDeleteSingle = null },
            title = { Text("Delete File?") },
            text = { Text("Are you sure you want to delete \"${target.name}\" from your device?") },
            confirmButton = {
                Button(
                    onClick = {
                        pendingDeleteSingle = null
                        val deleted = try { target.file.delete() } catch (_: Exception) { false }
                        if (deleted) {
                            allFiles = allFiles.filterNot { it.id == target.id }
                            selectedIds.remove(target.id)
                            onMessage("Deleted \"${target.name}\"")
                        } else {
                            onMessage("Could not delete \"${target.name}\"")
                        }
                    },
                    colors = ButtonDefaults.buttonColors(containerColor = p.red)
                ) { Text("Delete") }
            },
            dismissButton = {
                TextButton(onClick = { pendingDeleteSingle = null }) { Text("Cancel") }
            }
        )
    }

    // Bulk Delete Confirmation (explicitly shows quantity!)
    pendingDeleteBulk?.let { batch ->
        val qty = batch.size
        AlertDialog(
            onDismissRequest = { pendingDeleteBulk = null },
            title = { Text("Delete $qty Files?") },
            text = { Text("You are deleting bulk files: $qty file(s) selected to be deleted from your device.\n\nAre you sure you want to delete them?") },
            confirmButton = {
                Button(
                    onClick = {
                        pendingDeleteBulk = null
                        var okCount = 0
                        val gone = mutableSetOf<String>()
                        batch.forEach {
                            if (try { it.file.delete() } catch (_: Exception) { false }) {
                                okCount++
                                gone.add(it.id)
                            }
                        }
                        allFiles = allFiles.filterNot { it.id in gone }
                        selectedIds.removeAll(gone)
                        onMessage("Deleted $okCount/$qty file(s) from device")
                    },
                    colors = ButtonDefaults.buttonColors(containerColor = p.red)
                ) { Text("Delete $qty") }
            },
            dismissButton = {
                TextButton(onClick = { pendingDeleteBulk = null }) { Text("Cancel") }
            }
        )
    }
}

@Composable
private fun DeviceFileRow(
    item: LocalDeviceFile,
    checked: Boolean,
    busy: Boolean,
    matchPercent: Int? = null,
    onPreview: () -> Unit,
    onToggle: () -> Unit,
    onUpload: () -> Unit,
    onDelete: () -> Unit
) {
    val p = LocalMpcPalette.current
    val isImage = item.category == "image" || item.mime.startsWith("image/")
    val isVideo = item.category == "video" || item.mime.startsWith("video/")

    Column(
        modifier = Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(12.dp))
            .background(if (checked) p.panel2 else p.panel)
            .border(1.dp, if (checked) p.accent else p.border, RoundedCornerShape(12.dp))
            .padding(horizontal = 8.dp, vertical = 8.dp)
    ) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Checkbox(checked = checked, onCheckedChange = { onToggle() })

            // Tiny crisp thumbnail — tap to open full-page bleeding preview!
            Box(
                modifier = Modifier
                    .size(54.dp)
                    .clip(RoundedCornerShape(9.dp))
                    .background(p.surface)
                    .border(1.dp, p.border, RoundedCornerShape(9.dp))
                    .clickable { onPreview() },
                contentAlignment = Alignment.Center
            ) {
                if (isImage) {
                    AsyncImage(
                        model = item.file,
                        contentDescription = item.name,
                        contentScale = ContentScale.Crop,
                        modifier = Modifier.fillMaxSize()
                    )
                } else if (isVideo) {
                    Box(
                        modifier = Modifier
                            .fillMaxSize()
                            .background(Color(0xFF1F2937)),
                        contentAlignment = Alignment.Center
                    ) {
                        Icon(
                            Icons.Default.PlayArrow,
                            contentDescription = "Play video",
                            tint = Color.White,
                            modifier = Modifier.size(28.dp)
                        )
                    }
                } else {
                    Text(FileHelpers.emojiForMime(item.mime, false), fontSize = 26.sp)
                }
            }

            Spacer(Modifier.width(10.dp))
            Column(
                modifier = Modifier
                    .weight(1f)
                    .clickable { onPreview() }
            ) {
                Text(
                    item.name,
                    fontSize = 13.sp,
                    fontWeight = FontWeight.SemiBold,
                    color = p.text,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis
                )
                Text(
                    "${item.folder} · ${FileHelpers.formatBytes(item.size)}",
                    fontSize = 11.sp,
                    color = p.muted,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis
                )
                Row(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalAlignment = Alignment.CenterVertically) {
                    Text(
                        "Tap to view",
                        fontSize = 10.sp,
                        color = p.accent,
                        fontWeight = FontWeight.Medium
                    )
                    if (matchPercent != null) {
                        Text(
                            "✨ ${matchPercent}% match",
                            fontSize = 10.sp,
                            color = p.green,
                            fontWeight = FontWeight.Bold,
                            modifier = Modifier
                                .clip(RoundedCornerShape(99.dp))
                                .background(p.green.copy(alpha = 0.14f))
                                .padding(horizontal = 6.dp, vertical = 1.dp)
                        )
                    }
                }
            }
        }
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .padding(start = 42.dp, top = 6.dp),
            horizontalArrangement = Arrangement.spacedBy(8.dp)
        ) {
            Button(
                onClick = onUpload,
                enabled = !busy,
                colors = ButtonDefaults.buttonColors(containerColor = p.green),
                contentPadding = PaddingValues(horizontal = 10.dp, vertical = 4.dp),
                modifier = Modifier.height(32.dp)
            ) {
                Text("Upload to ProDrive", fontSize = 11.sp, fontWeight = FontWeight.Bold)
            }
            OutlinedButton(
                onClick = onDelete,
                enabled = !busy,
                contentPadding = PaddingValues(horizontal = 10.dp, vertical = 4.dp),
                modifier = Modifier.height(32.dp)
            ) {
                Text("Delete", fontSize = 11.sp, color = p.red, fontWeight = FontWeight.SemiBold)
            }
        }
    }
}
