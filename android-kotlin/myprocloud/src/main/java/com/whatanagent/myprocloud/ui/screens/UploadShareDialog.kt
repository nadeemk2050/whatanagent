package com.whatanagent.myprocloud.ui.screens

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.ArrowBack
import androidx.compose.material.icons.filled.AutoAwesome
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.CreateNewFolder
import androidx.compose.material.icons.filled.Folder
import androidx.compose.material.icons.filled.KeyboardArrowDown
import androidx.compose.material.icons.filled.KeyboardArrowUp
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import coil.compose.AsyncImage
import com.whatanagent.myprocloud.data.CloudItem
import com.whatanagent.myprocloud.data.PendingUploadFile
import com.whatanagent.myprocloud.data.RecentLocation
import com.whatanagent.myprocloud.ui.theme.LocalMpcPalette
import com.whatanagent.myprocloud.util.FileHelpers

@Composable
fun UploadShareDialog(
    files: List<PendingUploadFile>,
    rootId: String,
    rootName: String,
    currentFolderId: String,
    allFolders: List<CloudItem>,
    recentLocations: List<RecentLocation>,
    duplicateHint: String?,
    onCreateFolder: suspend (parentId: String, name: String) -> CloudItem?,
    onCancel: () -> Unit,
    onConfirmUpload: (chosenNames: List<String>, targetLocation: RecentLocation) -> Unit
) {
    val p = LocalMpcPalette.current
    val folderList = remember { mutableStateListOf<CloudItem>().apply { addAll(allFolders) } }

    fun pathOf(id: String): String {
        if (id == rootId) return rootName
        val it = folderList.find { it.gdriveFileId == id } ?: return rootName
        return if (it.relPath.isNotBlank()) "$rootName / ${it.relPath}" else it.name
    }

    var selectedLoc by remember {
        val last = recentLocations.firstOrNull { r -> r.id == rootId || folderList.any { it.gdriveFileId == r.id } }
        val init = last ?: RecentLocation(
            id = currentFolderId.ifBlank { rootId },
            label = folderList.find { it.gdriveFileId == currentFolderId }?.name ?: rootName,
            path = pathOf(currentFolderId.ifBlank { rootId })
        )
        mutableStateOf(init)
    }

    var pickerOpen by remember { mutableStateOf(false) }
    var browseId by remember { mutableStateOf(selectedLoc.id) }
    var showNewFolderDialog by remember { mutableStateOf(false) }
    var newFolderName by remember { mutableStateOf("") }
    val names = remember(files) { mutableStateListOf<String>().apply { files.forEach { add(it.originalName) } } }
    val isSingle = files.size == 1
    val first = files.first()

    // Use a coroutine launcher via LaunchedEffect trigger for folder creation
    var pendingNewFolder by remember { mutableStateOf<String?>(null) }
    LaunchedEffect(pendingNewFolder) {
        val n = pendingNewFolder ?: return@LaunchedEffect
        val created = onCreateFolder(browseId, n)
        if (created != null) {
            folderList.add(created)
            browseId = created.gdriveFileId
            selectedLoc = RecentLocation(created.gdriveFileId, created.name, pathOf(created.gdriveFileId))
        }
        pendingNewFolder = null
    }

    Surface(
        modifier = Modifier.fillMaxSize(),
        color = p.bg
    ) {
        Column(modifier = Modifier.fillMaxSize()) {
            // Top bar matching Google Drive mobile upload screen
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .background(p.panel)
                    .border(width = 1.dp, color = p.border)
                    .padding(horizontal = 12.dp, vertical = 10.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.SpaceBetween
            ) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    IconButton(onClick = onCancel) {
                        Icon(Icons.Default.Close, contentDescription = "Cancel", tint = p.text)
                    }
                    Text("Upload to myProCloud", fontSize = 17.sp, fontWeight = FontWeight.Bold, color = p.text)
                }
                Button(
                    onClick = {
                        val finalNames = files.mapIndexed { idx, f ->
                            val typed = names.getOrElse(idx) { f.originalName }.trim()
                            if (typed.isEmpty()) f.originalName else typed
                        }
                        onConfirmUpload(finalNames, selectedLoc)
                    },
                    shape = RoundedCornerShape(999.dp),
                    colors = ButtonDefaults.buttonColors(containerColor = p.accentBtn)
                ) {
                    Text("Upload", fontWeight = FontWeight.Bold)
                }
            }

            Column(
                modifier = Modifier
                    .fillMaxSize()
                    .verticalScroll(rememberScrollState())
                    .padding(16.dp),
                horizontalAlignment = Alignment.CenterHorizontally
            ) {
                // Preview Box
                Box(
                    modifier = Modifier
                        .size(width = 176.dp, height = 152.dp)
                        .clip(RoundedCornerShape(18.dp))
                        .background(p.panel)
                        .border(1.dp, p.borderHi, RoundedCornerShape(18.dp)),
                    contentAlignment = Alignment.Center
                ) {
                    if (isSingle && first.mime.startsWith("image/")) {
                        AsyncImage(
                            model = first.tempFile,
                            contentDescription = first.originalName,
                            contentScale = ContentScale.Crop,
                            modifier = Modifier.fillMaxSize()
                        )
                    } else {
                        Column(horizontalAlignment = Alignment.CenterHorizontally) {
                            Text(
                                text = if (isSingle) FileHelpers.emojiForMime(first.mime, false) else "📦",
                                fontSize = 46.sp
                            )
                            Spacer(Modifier.height(6.dp))
                            Text(
                                text = if (isSingle) FileHelpers.formatBytes(first.size) else "${files.size} files selected",
                                fontSize = 12.sp,
                                color = p.muted,
                                fontWeight = FontWeight.SemiBold
                            )
                        }
                    }
                }

                Spacer(Modifier.height(20.dp))

                // Editable File Name(s)
                if (isSingle) {
                    OutlinedTextField(
                        value = names[0],
                        onValueChange = { names[0] = it },
                        label = { Text("File name") },
                        singleLine = true,
                        modifier = Modifier.fillMaxWidth(),
                        shape = RoundedCornerShape(12.dp),
                        trailingIcon = {
                            Row {
                                IconButton(onClick = {
                                    names[0] = FileHelpers.suggestCleanName(names[0], first.mime)
                                }) {
                                    Icon(Icons.Default.AutoAwesome, contentDescription = "Smart Rename", tint = p.accent)
                                }
                                IconButton(onClick = {
                                    val dot = names[0].lastIndexOf('.')
                                    names[0] = if (dot > 0) names[0].substring(dot) else ""
                                }) {
                                    Icon(Icons.Default.Close, contentDescription = "Clear", tint = p.muted)
                                }
                            }
                        }
                    )

                    if (!duplicateHint.isNullOrBlank()) {
                        Spacer(Modifier.height(8.dp))
                        Text(
                            text = "⚠️ Similar file already exists: $duplicateHint",
                            fontSize = 12.sp,
                            color = p.amber,
                            modifier = Modifier
                                .fillMaxWidth()
                                .clip(RoundedCornerShape(10.dp))
                                .background(p.amber.copy(alpha = 0.12f))
                                .padding(10.dp)
                        )
                    }
                } else {
                    Column(modifier = Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                        files.forEachIndexed { idx, f ->
                            OutlinedTextField(
                                value = names[idx],
                                onValueChange = { names[idx] = it },
                                label = { Text("File ${idx + 1} (${FileHelpers.formatBytes(f.size)})") },
                                singleLine = true,
                                modifier = Modifier.fillMaxWidth(),
                                shape = RoundedCornerShape(10.dp)
                            )
                        }
                    }
                }

                Spacer(Modifier.height(14.dp))

                // Location selector dropdown
                Column(
                    modifier = Modifier
                        .fillMaxWidth()
                        .clip(RoundedCornerShape(12.dp))
                        .background(p.panel)
                        .border(1.5.dp, p.borderHi, RoundedCornerShape(12.dp))
                        .clickable {
                            pickerOpen = !pickerOpen
                            browseId = selectedLoc.id
                        }
                        .padding(horizontal = 14.dp, vertical = 12.dp)
                ) {
                    Text("Location", fontSize = 11.sp, fontWeight = FontWeight.Bold, color = p.muted)
                    Spacer(Modifier.height(4.dp))
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Icon(Icons.Default.Folder, contentDescription = null, tint = p.accent, modifier = Modifier.size(20.dp))
                        Spacer(Modifier.width(8.dp))
                        Text(
                            text = selectedLoc.path.ifBlank { selectedLoc.label },
                            fontSize = 14.sp,
                            fontWeight = FontWeight.SemiBold,
                            color = p.text,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis,
                            modifier = Modifier.weight(1f)
                        )
                        Icon(
                            if (pickerOpen) Icons.Default.KeyboardArrowUp else Icons.Default.KeyboardArrowDown,
                            contentDescription = null,
                            tint = p.muted
                        )
                    }
                }

                // Inline Folder Browser
                if (pickerOpen) {
                    Spacer(Modifier.height(10.dp))
                    val curFolder = folderList.find { it.gdriveFileId == browseId }
                    val parentBrowse = curFolder?.parentGdriveId?.takeIf { pid -> pid == rootId || folderList.any { it.gdriveFileId == pid } }
                        ?: if (browseId != rootId) rootId else ""
                    val children = folderList.filter { it.parentGdriveId == browseId }.sortedBy { it.name.lowercase() }

                    Column(
                        modifier = Modifier
                            .fillMaxWidth()
                            .clip(RoundedCornerShape(12.dp))
                            .background(p.surface)
                            .border(1.dp, p.borderHi, RoundedCornerShape(12.dp))
                            .padding(10.dp)
                    ) {
                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.SpaceBetween
                        ) {
                            Row(verticalAlignment = Alignment.CenterVertically, modifier = Modifier.weight(1f)) {
                                if (parentBrowse.isNotBlank()) {
                                    IconButton(onClick = { browseId = parentBrowse }, modifier = Modifier.size(32.dp)) {
                                        Icon(Icons.Default.ArrowBack, contentDescription = "Back", tint = p.text)
                                    }
                                }
                                Text(
                                    text = pathOf(browseId),
                                    fontSize = 12.sp,
                                    fontWeight = FontWeight.Bold,
                                    color = p.text,
                                    maxLines = 1,
                                    overflow = TextOverflow.Ellipsis
                                )
                            }
                            Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                                OutlinedButton(
                                    onClick = { newFolderName = ""; showNewFolderDialog = true },
                                    contentPadding = PaddingValues(horizontal = 8.dp, vertical = 4.dp),
                                    modifier = Modifier.height(32.dp)
                                ) {
                                    Icon(Icons.Default.CreateNewFolder, contentDescription = null, modifier = Modifier.size(16.dp))
                                    Spacer(Modifier.width(4.dp))
                                    Text("New", fontSize = 11.sp)
                                }
                                Button(
                                    onClick = {
                                        val lbl = folderList.find { it.gdriveFileId == browseId }?.name ?: rootName
                                        selectedLoc = RecentLocation(browseId, lbl, pathOf(browseId))
                                        pickerOpen = false
                                    },
                                    colors = ButtonDefaults.buttonColors(containerColor = p.green),
                                    contentPadding = PaddingValues(horizontal = 10.dp, vertical = 4.dp),
                                    modifier = Modifier.height(32.dp)
                                ) {
                                    Text("Save here", fontSize = 11.sp, fontWeight = FontWeight.Bold)
                                }
                            }
                        }

                        Spacer(Modifier.height(8.dp))
                        if (children.isEmpty()) {
                            Text(
                                "No subfolders here. Tap Save here or + New.",
                                fontSize = 12.sp,
                                color = p.muted,
                                modifier = Modifier.padding(12.dp)
                            )
                        } else {
                            LazyColumn(
                                modifier = Modifier.fillMaxWidth().heightIn(max = 220.dp),
                                verticalArrangement = Arrangement.spacedBy(4.dp)
                            ) {
                                items(children, key = { it.gdriveFileId }) { child ->
                                    Row(
                                        modifier = Modifier
                                            .fillMaxWidth()
                                            .clip(RoundedCornerShape(9.dp))
                                            .background(p.panel)
                                            .border(1.dp, p.border, RoundedCornerShape(9.dp))
                                            .clickable { browseId = child.gdriveFileId }
                                            .padding(horizontal = 12.dp, vertical = 10.dp),
                                        verticalAlignment = Alignment.CenterVertically
                                    ) {
                                        Text("📁 ${child.name}", fontSize = 13.sp, fontWeight = FontWeight.SemiBold, color = p.text, modifier = Modifier.weight(1f))
                                        Text("›", color = p.muted, fontSize = 16.sp)
                                    }
                                }
                            }
                        }
                    }
                }

                // 3 Recent Locations Quick Chips
                val quickRecents = recentLocations.take(3)
                if (quickRecents.isNotEmpty()) {
                    Spacer(Modifier.height(16.dp))
                    Text(
                        text = "RECENT LOCATIONS",
                        fontSize = 11.sp,
                        fontWeight = FontWeight.Bold,
                        color = p.muted,
                        modifier = Modifier.fillMaxWidth()
                    )
                    Spacer(Modifier.height(6.dp))
                    LazyRow(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.spacedBy(8.dp)
                    ) {
                        items(quickRecents, key = { it.id }) { loc ->
                            val active = loc.id == selectedLoc.id
                            FilterChip(
                                selected = active,
                                onClick = {
                                    selectedLoc = loc
                                    browseId = loc.id
                                    pickerOpen = false
                                },
                                label = { Text("📁 ${loc.label}", maxLines = 1) }
                            )
                        }
                    }
                }
            }
        }
    }

    if (showNewFolderDialog) {
        AlertDialog(
            onDismissRequest = { showNewFolderDialog = false },
            title = { Text("Create New Folder") },
            text = {
                OutlinedTextField(
                    value = newFolderName,
                    onValueChange = { newFolderName = it },
                    label = { Text("Folder name") },
                    singleLine = true,
                    modifier = Modifier.fillMaxWidth()
                )
            },
            confirmButton = {
                Button(
                    onClick = {
                        val n = newFolderName.trim()
                        showNewFolderDialog = false
                        if (n.isNotBlank()) pendingNewFolder = n
                    },
                    enabled = newFolderName.isNotBlank()
                ) { Text("Create") }
            },
            dismissButton = {
                TextButton(onClick = { showNewFolderDialog = false }) { Text("Cancel") }
            }
        )
    }
}
