package com.whatanagent.myprocloud.ui.screens

import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.items
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.ArrowBack
import androidx.compose.material.icons.filled.CameraAlt
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.CreateNewFolder
import androidx.compose.material.icons.filled.GridView
import androidx.compose.material.icons.filled.Menu
import androidx.compose.material.icons.filled.Refresh
import androidx.compose.material.icons.filled.Search
import androidx.compose.material.icons.filled.UploadFile
import androidx.compose.material.icons.filled.ViewList
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import coil.compose.AsyncImage
import com.whatanagent.myprocloud.R
import com.whatanagent.myprocloud.data.Breadcrumb
import com.whatanagent.myprocloud.data.CloudItem
import com.whatanagent.myprocloud.data.FileFilter
import com.whatanagent.myprocloud.data.SortOrder
import com.whatanagent.myprocloud.data.UserProfile
import com.whatanagent.myprocloud.ui.theme.LocalMpcPalette
import com.whatanagent.myprocloud.util.FileHelpers

@Composable
fun ExplorerScreen(
    user: UserProfile,
    items: List<CloudItem>,
    breadcrumbs: List<Breadcrumb>,
    filter: FileFilter,
    sortOrder: SortOrder,
    isGrid: Boolean,
    isLoading: Boolean,
    statusBanner: String,
    searchQuery: String,
    isRoshan: Boolean,
    onSearchChange: (String) -> Unit,
    onFilterChange: (FileFilter) -> Unit,
    onSortChange: (SortOrder) -> Unit,
    onToggleView: () -> Unit,
    onToggleTheme: () -> Unit,
    onNavigateFolder: (String) -> Unit,
    onRefresh: () -> Unit,
    onNewFolder: () -> Unit,
    onPickUpload: () -> Unit,
    onCamera: () -> Unit,
    onOpenDeviceExplorer: () -> Unit,
    onOpenStorage: () -> Unit,
    onOpenSettings: () -> Unit,
    onLockNow: (() -> Unit)?,
    onLogout: () -> Unit,
    onItemOpen: (CloudItem) -> Unit,
    onItemDownload: (CloudItem) -> Unit,
    onItemPin: (CloudItem) -> Unit,
    onItemToggleCloudOnly: (CloudItem) -> Unit,
    onItemRename: (CloudItem) -> Unit,
    onItemDelete: (CloudItem) -> Unit,
    onItemUntrash: (CloudItem) -> Unit
) {
    val p = LocalMpcPalette.current
    var showSearch by remember { mutableStateOf(false) }
    var menuOpen by remember { mutableStateOf(false) }
    var sortMenuOpen by remember { mutableStateOf(false) }
    val isTrash = filter == FileFilter.TRASH

    val visible = remember(items, filter, sortOrder) {
        val f = if (filter == FileFilter.ALL || filter == FileFilter.TRASH) items else items.filter { it ->
            if (it.isFolder) return@filter false
            val m = it.mime.lowercase()
            when (filter) {
                FileFilter.PINNED -> it.pinned
                FileFilter.PDF -> m.contains("pdf") || it.name.lowercase().endsWith(".pdf")
                FileFilter.IMAGE -> m.startsWith("image/")
                FileFilter.VIDEO -> m.startsWith("video/")
                FileFilter.AUDIO -> m.startsWith("audio/")
                FileFilter.CLOUD -> it.cloudOnly
                FileFilter.LOCAL -> !it.cloudOnly
                else -> true
            }
        }
        f.sortedWith(
            compareByDescending<CloudItem> { it.isFolder }.let { cmp ->
                when (sortOrder) {
                    SortOrder.NAME -> cmp.thenBy { it.name.lowercase() }
                    SortOrder.SIZE -> cmp.thenByDescending { it.size }
                    SortOrder.OLDEST -> cmp.thenBy { it.modifiedTime }
                    SortOrder.NEWEST -> cmp.thenByDescending { it.modifiedTime }
                }
            }
        )
    }

    Column(
        modifier = Modifier
            .fillMaxSize()
            .background(p.bg)
    ) {
        // Compact icon-first top bar
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .background(p.panel)
                .border(width = 1.dp, color = p.border)
                .padding(horizontal = 10.dp, vertical = 8.dp),
            verticalAlignment = Alignment.CenterVertically
        ) {
            Image(
                painter = painterResource(id = R.drawable.myprocloud_logo),
                contentDescription = "myProCloud",
                contentScale = ContentScale.Crop,
                modifier = Modifier
                    .size(34.dp)
                    .clip(RoundedCornerShape(10.dp))
            )
            Spacer(Modifier.width(8.dp))
            if (showSearch) {
                OutlinedTextField(
                    value = searchQuery,
                    onValueChange = onSearchChange,
                    placeholder = { Text("Search files...", fontSize = 13.sp) },
                    singleLine = true,
                    modifier = Modifier.weight(1f).height(48.dp),
                    shape = RoundedCornerShape(10.dp),
                    trailingIcon = {
                        IconButton(onClick = { onSearchChange(""); showSearch = false }) {
                            Icon(Icons.Default.Close, contentDescription = "Close", modifier = Modifier.size(18.dp))
                        }
                    }
                )
            } else {
                Column(modifier = Modifier.weight(1f)) {
                    Text("myProCloud", fontSize = 15.sp, fontWeight = FontWeight.Bold, color = p.text)
                    val quota = if (user.quotaGb > 0) "${FileHelpers.formatBytes(user.bytesUsed)} / ${user.quotaGb.toInt()} GB"
                    else "${FileHelpers.formatBytes(user.bytesUsed)} used"
                    Text("${user.username} · $quota", fontSize = 11.sp, color = p.muted, maxLines = 1)
                }
                IconButton(onClick = { showSearch = true }, modifier = Modifier.size(36.dp)) {
                    Icon(Icons.Default.Search, contentDescription = "Search", tint = p.text)
                }
                IconButton(onClick = onNewFolder, modifier = Modifier.size(36.dp)) {
                    Icon(Icons.Default.CreateNewFolder, contentDescription = "New Folder", tint = p.accent)
                }
                IconButton(onClick = onPickUpload, modifier = Modifier.size(36.dp)) {
                    Icon(Icons.Default.UploadFile, contentDescription = "Upload", tint = p.green)
                }
                IconButton(onClick = onCamera, modifier = Modifier.size(36.dp)) {
                    Icon(Icons.Default.CameraAlt, contentDescription = "Camera", tint = p.text)
                }
                IconButton(onClick = onToggleView, modifier = Modifier.size(36.dp)) {
                    Icon(if (isGrid) Icons.Default.ViewList else Icons.Default.GridView, contentDescription = "View", tint = p.text)
                }
            }

            // Top-right 3-line Hamburger Menu
            Box {
                IconButton(onClick = { menuOpen = true }, modifier = Modifier.size(36.dp)) {
                    Icon(Icons.Default.Menu, contentDescription = "Menu", tint = p.text)
                }
                DropdownMenu(expanded = menuOpen, onDismissRequest = { menuOpen = false }) {
                    DropdownMenuItem(
                        text = { Text("📂 File Explorer", fontWeight = FontWeight.Bold) },
                        onClick = { menuOpen = false; onOpenDeviceExplorer() }
                    )
                    HorizontalDivider()
                    DropdownMenuItem(
                        text = { Text("📱 Storage (Keep Last N)") },
                        onClick = { menuOpen = false; onOpenStorage() }
                    )
                    DropdownMenuItem(
                        text = { Text("↻ Refresh Cloud") },
                        onClick = { menuOpen = false; onRefresh() }
                    )
                    DropdownMenuItem(
                        text = { Text(if (isRoshan) "🌙 Dark View" else "☀️ Roshan Golden View") },
                        onClick = { menuOpen = false; onToggleTheme() }
                    )
                    DropdownMenuItem(
                        text = { Text("⚙️ Settings & Activity Log") },
                        onClick = { menuOpen = false; onOpenSettings() }
                    )
                    if (onLockNow != null) {
                        DropdownMenuItem(
                            text = { Text("🔒 Lock App") },
                            onClick = { menuOpen = false; onLockNow() }
                        )
                    }
                    HorizontalDivider()
                    DropdownMenuItem(
                        text = { Text("⎋ Sign out", color = p.red) },
                        onClick = { menuOpen = false; onLogout() }
                    )
                }
            }
        }

        // Prominent Folder Path & Back Bar
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .background(p.surface)
                .border(width = 1.dp, color = p.border)
                .padding(horizontal = 12.dp, vertical = 8.dp),
            verticalAlignment = Alignment.CenterVertically
        ) {
            if (breadcrumbs.size > 1 && !isTrash) {
                IconButton(
                    onClick = { onNavigateFolder(breadcrumbs[breadcrumbs.size - 2].id) },
                    modifier = Modifier.size(28.dp)
                ) {
                    Icon(Icons.Default.ArrowBack, contentDescription = "Back", tint = p.text, modifier = Modifier.size(18.dp))
                }
                Spacer(Modifier.width(4.dp))
            }
            LazyRow(
                modifier = Modifier.weight(1f),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(4.dp)
            ) {
                if (isTrash) {
                    item {
                        Text("🗑️ Recycle Bin / Trash", fontSize = 13.sp, fontWeight = FontWeight.Bold, color = p.red)
                    }
                } else {
                    items(breadcrumbs.size) { idx ->
                        val c = breadcrumbs[idx]
                        val last = idx == breadcrumbs.lastIndex
                        if (idx > 0) Text("›", color = p.muted, fontSize = 14.sp)
                        Text(
                            text = if (idx == 0) "🏠 ${c.name}" else c.name,
                            fontSize = 13.sp,
                            fontWeight = if (last) FontWeight.Bold else FontWeight.SemiBold,
                            color = if (last) p.text else p.accent,
                            modifier = Modifier
                                .clip(RoundedCornerShape(6.dp))
                                .background(if (last) p.panel2 else p.surface)
                                .clickable(enabled = !last) { onNavigateFolder(c.id) }
                                .padding(horizontal = 6.dp, vertical = 2.dp)
                        )
                    }
                }
            }
            Spacer(Modifier.width(6.dp))
            Text("${visible.size}", fontSize = 12.sp, fontWeight = FontWeight.Bold, color = p.muted)
        }

        // Smart Filter Pills & Sort
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .background(p.bg)
                .padding(horizontal = 10.dp, vertical = 6.dp),
            verticalAlignment = Alignment.CenterVertically
        ) {
            LazyRow(
                modifier = Modifier.weight(1f),
                horizontalArrangement = Arrangement.spacedBy(6.dp)
            ) {
                items(FileFilter.values()) { f ->
                    FilterChip(
                        selected = filter == f,
                        onClick = { onFilterChange(f) },
                        label = { Text(f.label, fontSize = 11.sp) }
                    )
                }
            }
            Box {
                TextButton(onClick = { sortMenuOpen = true }, contentPadding = PaddingValues(horizontal = 8.dp)) {
                    Text(sortOrder.label, fontSize = 11.sp, color = p.muted)
                }
                DropdownMenu(expanded = sortMenuOpen, onDismissRequest = { sortMenuOpen = false }) {
                    SortOrder.values().forEach { s ->
                        DropdownMenuItem(text = { Text(s.label) }, onClick = { onSortChange(s); sortMenuOpen = false })
                    }
                }
            }
        }

        // Upload / Sync Status Banner
        if (statusBanner.isNotBlank()) {
            Text(
                text = statusBanner,
                fontSize = 12.sp,
                fontWeight = FontWeight.Bold,
                color = p.accent,
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(horizontal = 12.dp, vertical = 4.dp)
                    .clip(RoundedCornerShape(8.dp))
                    .background(p.accent.copy(alpha = 0.1f))
                    .padding(8.dp)
            )
        }

        if (isLoading && visible.isEmpty()) {
            Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
                CircularProgressIndicator(color = p.accentBtn)
            }
        } else if (visible.isEmpty()) {
            Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
                Column(horizontalAlignment = Alignment.CenterHorizontally, modifier = Modifier.padding(24.dp)) {
                    Text(if (isTrash) "🗑️" else "☁️", fontSize = 44.sp)
                    Spacer(Modifier.height(8.dp))
                    Text(
                        if (isTrash) "Trash is empty" else "This folder is empty",
                        fontWeight = FontWeight.Bold,
                        color = p.text
                    )
                    Text(
                        if (isTrash) "Deleted files appear here so you can restore them."
                        else "Tap Upload, Camera, or open ☰ → File Explorer to clean phone storage.",
                        fontSize = 12.sp,
                        color = p.muted
                    )
                }
            }
        } else if (isGrid) {
            LazyVerticalGrid(
                columns = GridCells.Adaptive(155.dp),
                contentPadding = PaddingValues(10.dp),
                horizontalArrangement = Arrangement.spacedBy(10.dp),
                verticalArrangement = Arrangement.spacedBy(10.dp),
                modifier = Modifier.fillMaxSize()
            ) {
                items(visible, key = { it.gdriveFileId }) { it ->
                    CloudItemCard(
                        item = it,
                        isTrash = isTrash,
                        onOpen = { onItemOpen(it) },
                        onDownload = { onItemDownload(it) },
                        onPin = { onItemPin(it) },
                        onToggleCloud = { onItemToggleCloudOnly(it) },
                        onRename = { onItemRename(it) },
                        onDelete = { onItemDelete(it) },
                        onUntrash = { onItemUntrash(it) }
                    )
                }
            }
        } else {
            LazyColumn(
                contentPadding = PaddingValues(10.dp),
                verticalArrangement = Arrangement.spacedBy(8.dp),
                modifier = Modifier.fillMaxSize()
            ) {
                items(visible, key = { it.gdriveFileId }) { it ->
                    CloudItemRow(
                        item = it,
                        isTrash = isTrash,
                        onOpen = { onItemOpen(it) },
                        onDownload = { onItemDownload(it) },
                        onPin = { onItemPin(it) },
                        onToggleCloud = { onItemToggleCloudOnly(it) },
                        onRename = { onItemRename(it) },
                        onDelete = { onItemDelete(it) },
                        onUntrash = { onItemUntrash(it) }
                    )
                }
            }
        }
    }
}

@Composable
private fun CloudItemCard(
    item: CloudItem,
    isTrash: Boolean,
    onOpen: () -> Unit,
    onDownload: () -> Unit,
    onPin: () -> Unit,
    onToggleCloud: () -> Unit,
    onRename: () -> Unit,
    onDelete: () -> Unit,
    onUntrash: () -> Unit
) {
    val p = LocalMpcPalette.current
    var menuOpen by remember { mutableStateOf(false) }

    Column(
        modifier = Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(12.dp))
            .background(p.panel)
            .border(1.dp, p.border, RoundedCornerShape(12.dp))
            .clickable { if (!isTrash) onOpen() }
            .padding(8.dp)
    ) {
        Box(
            modifier = Modifier
                .fillMaxWidth()
                .height(106.dp)
                .clip(RoundedCornerShape(8.dp))
                .background(p.surface),
            contentAlignment = Alignment.Center
        ) {
            if (!item.isFolder && item.mime.startsWith("image/")) {
                AsyncImage(
                    model = item.thumbUrl,
                    contentDescription = item.name,
                    contentScale = ContentScale.Crop,
                    modifier = Modifier.fillMaxSize()
                )
            } else {
                Text(FileHelpers.emojiForMime(item.mime, item.isFolder), fontSize = 36.sp)
            }
            if (!isTrash && !item.isFolder && item.cloudOnly) {
                Text(
                    "☁️",
                    fontSize = 11.sp,
                    modifier = Modifier
                        .align(Alignment.TopEnd)
                        .padding(5.dp)
                        .clip(RoundedCornerShape(99.dp))
                        .background(p.panel.copy(alpha = 0.9f))
                        .padding(horizontal = 6.dp, vertical = 2.dp)
                )
            }
            if (!isTrash && item.pinned) {
                Text(
                    "📌",
                    fontSize = 11.sp,
                    modifier = Modifier
                        .align(Alignment.BottomStart)
                        .padding(5.dp)
                        .clip(RoundedCornerShape(99.dp))
                        .background(p.panel.copy(alpha = 0.9f))
                        .padding(horizontal = 5.dp, vertical = 2.dp)
                )
            }
        }
        Spacer(Modifier.height(6.dp))
        Row(verticalAlignment = Alignment.CenterVertically) {
            Column(modifier = Modifier.weight(1f)) {
                Text(item.name, fontSize = 12.sp, fontWeight = FontWeight.SemiBold, color = p.text, maxLines = 1, overflow = TextOverflow.Ellipsis)
                Text(if (item.isFolder) "Folder" else FileHelpers.formatBytes(item.size), fontSize = 10.sp, color = p.muted)
            }
            Box {
                Text(
                    "⋮",
                    fontSize = 18.sp,
                    color = p.muted,
                    modifier = Modifier.clickable { menuOpen = true }.padding(horizontal = 6.dp, vertical = 2.dp)
                )
                ItemActionsMenu(menuOpen, isTrash, item, { menuOpen = false }, onDownload, onPin, onToggleCloud, onRename, onDelete, onUntrash)
            }
        }
    }
}

@Composable
private fun CloudItemRow(
    item: CloudItem,
    isTrash: Boolean,
    onOpen: () -> Unit,
    onDownload: () -> Unit,
    onPin: () -> Unit,
    onToggleCloud: () -> Unit,
    onRename: () -> Unit,
    onDelete: () -> Unit,
    onUntrash: () -> Unit
) {
    val p = LocalMpcPalette.current
    var menuOpen by remember { mutableStateOf(false) }

    Row(
        modifier = Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(12.dp))
            .background(p.panel)
            .border(1.dp, p.border, RoundedCornerShape(12.dp))
            .clickable { if (!isTrash) onOpen() }
            .padding(horizontal = 10.dp, vertical = 9.dp),
        verticalAlignment = Alignment.CenterVertically
    ) {
        Box(
            modifier = Modifier
                .size(44.dp)
                .clip(RoundedCornerShape(9.dp))
                .background(p.surface),
            contentAlignment = Alignment.Center
        ) {
            if (!item.isFolder && item.mime.startsWith("image/")) {
                AsyncImage(
                    model = item.thumbUrl,
                    contentDescription = item.name,
                    contentScale = ContentScale.Crop,
                    modifier = Modifier.fillMaxSize()
                )
            } else {
                Text(FileHelpers.emojiForMime(item.mime, item.isFolder), fontSize = 22.sp)
            }
        }
        Spacer(Modifier.width(10.dp))
        Column(modifier = Modifier.weight(1f)) {
            Text(
                text = (if (item.pinned) "📌 " else "") + item.name,
                fontSize = 13.sp,
                fontWeight = FontWeight.SemiBold,
                color = p.text,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis
            )
            val badge = if (isTrash) "In Trash" else if (item.isFolder) "Folder"
            else "${FileHelpers.formatBytes(item.size)} · ${if (item.cloudOnly) "☁️ Cloud Only" else "💾 Local+Cloud"}"
            Text(badge, fontSize = 11.sp, color = p.muted, maxLines = 1)
        }
        Box {
            Text(
                "⋮",
                fontSize = 20.sp,
                color = p.muted,
                modifier = Modifier.clickable { menuOpen = true }.padding(horizontal = 8.dp, vertical = 4.dp)
            )
            ItemActionsMenu(menuOpen, isTrash, item, { menuOpen = false }, onDownload, onPin, onToggleCloud, onRename, onDelete, onUntrash)
        }
    }
}

@Composable
private fun ItemActionsMenu(
    expanded: Boolean,
    isTrash: Boolean,
    item: CloudItem,
    onDismiss: () -> Unit,
    onDownload: () -> Unit,
    onPin: () -> Unit,
    onToggleCloud: () -> Unit,
    onRename: () -> Unit,
    onDelete: () -> Unit,
    onUntrash: () -> Unit
) {
    DropdownMenu(expanded = expanded, onDismissRequest = onDismiss) {
        if (isTrash) {
            DropdownMenuItem(text = { Text("↩ Restore") }, onClick = { onDismiss(); onUntrash() })
            DropdownMenuItem(text = { Text("🗑️ Delete Forever") }, onClick = { onDismiss(); onDelete() })
        } else {
            if (!item.isFolder) {
                DropdownMenuItem(text = { Text("⬇️ Download / Open") }, onClick = { onDismiss(); onDownload() })
                DropdownMenuItem(
                    text = { Text(if (item.pinned) "Unpin Favorite" else "📌 Pin Offline Favorite") },
                    onClick = { onDismiss(); onPin() }
                )
                DropdownMenuItem(
                    text = { Text(if (item.cloudOnly) "💾 Restore Local" else "☁️ Cloud Only") },
                    onClick = { onDismiss(); onToggleCloud() }
                )
            }
            DropdownMenuItem(text = { Text("✏️ Rename") }, onClick = { onDismiss(); onRename() })
            DropdownMenuItem(text = { Text("🗑️ Move to Trash") }, onClick = { onDismiss(); onDelete() })
        }
    }
}
