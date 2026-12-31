package com.whatanagent.myprocloud

import android.Manifest
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.widget.Toast
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.result.contract.ActivityResultContracts
import androidx.core.content.ContextCompat
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.core.content.FileProvider
import coil.compose.AsyncImage
import com.whatanagent.myprocloud.data.*
import com.whatanagent.myprocloud.sync.AutoSyncWorker
import com.whatanagent.myprocloud.sync.DeviceScanner
import com.whatanagent.myprocloud.ui.screens.*
import com.whatanagent.myprocloud.ui.theme.LocalMpcPalette
import com.whatanagent.myprocloud.ui.theme.MyProCloudTheme
import com.whatanagent.myprocloud.util.FileHelpers
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Semaphore
import kotlinx.coroutines.sync.withPermit
import java.io.File

class MainActivity : ComponentActivity() {

    private lateinit var prefs: PrefsStore
    private lateinit var api: MyProCloudApi

    private val incomingShareFiles = mutableStateListOf<PendingUploadFile>()
    private val scannedPages = mutableStateListOf<ScannedPage>()
    private var showScannerState = mutableStateOf(false)
    private var pendingCameraFile: File? = null

    private val pickFilesLauncher = registerForActivityResult(ActivityResultContracts.OpenMultipleDocuments()) { uris ->
        if (uris.isNotEmpty()) {
            val copied = uris.mapNotNull { FileHelpers.copyUriToTempFile(this, it) }
            if (copied.isNotEmpty()) {
                incomingShareFiles.clear()
                incomingShareFiles.addAll(copied)
            }
        }
    }

    private val pickScanGalleryLauncher = registerForActivityResult(ActivityResultContracts.GetMultipleContents()) { uris ->
        if (uris.isNotEmpty()) {
            val copied = uris.mapNotNull { FileHelpers.copyUriToTempFile(this, it) }
            if (copied.isNotEmpty()) {
                copied.forEach { scannedPages.add(ScannedPage(it.tempFile)) }
                showScannerState.value = true
            }
        }
    }

    private val cameraPermissionLauncher = registerForActivityResult(ActivityResultContracts.RequestPermission()) { granted ->
        if (granted) {
            launchCameraInternal()
        } else {
            Toast.makeText(
                this,
                "Camera permission denied. Enable Camera in App Settings or tap Import to pick images.",
                Toast.LENGTH_LONG
            ).show()
        }
    }

    private val takePictureLauncher = registerForActivityResult(ActivityResultContracts.TakePicture()) { success ->
        val file = pendingCameraFile
        pendingCameraFile = null
        if (success && file != null && file.exists() && file.length() > 0) {
            scannedPages.add(ScannedPage(file))
            showScannerState.value = true
        }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        prefs = PrefsStore(this)
        api = MyProCloudApi(prefs)

        handleShareIntent(intent)

        setContent {
            var isRoshan by remember { mutableStateOf(prefs.isRoshanTheme) }
            var user by remember { mutableStateOf(prefs.userProfile) }
            var isLocked by remember { mutableStateOf(prefs.pinHash.isNotBlank() && prefs.token.isNotBlank()) }
            var loginLoading by remember { mutableStateOf(false) }
            var loginError by remember { mutableStateOf("") }

            var items by remember { mutableStateOf<List<CloudItem>>(emptyList()) }
            var allFolders by remember { mutableStateOf<List<CloudItem>>(emptyList()) }
            var breadcrumbs by remember { mutableStateOf<List<Breadcrumb>>(emptyList()) }
            var currentFolderId by remember { mutableStateOf(user?.gdriveFolderId ?: "") }
            var filter by remember { mutableStateOf(FileFilter.ALL) }
            var sortOrder by remember { mutableStateOf(SortOrder.NEWEST) }
            var isGrid by remember { mutableStateOf(prefs.isGridView) }
            var searchQuery by remember { mutableStateOf("") }
            var isLoading by remember { mutableStateOf(false) }
            var statusBanner by remember { mutableStateOf("") }
            var logs by remember { mutableStateOf<List<SyncLogEntry>>(emptyList()) }

            var showDeviceExplorer by remember { mutableStateOf(false) }
            var showStorageDialog by remember { mutableStateOf(false) }
            var storageStats by remember { mutableStateOf<StorageStats?>(null) }
            var showSettingsDialog by remember { mutableStateOf(false) }
            var showNewFolderDialog by remember { mutableStateOf(false) }
            var renameTarget by remember { mutableStateOf<CloudItem?>(null) }
            var previewTarget by remember { mutableStateOf<CloudItem?>(null) }
            var duplicateHint by remember { mutableStateOf<String?>(null) }

            val scope = rememberCoroutineScope()

            fun toast(msg: String) = Toast.makeText(this@MainActivity, msg, Toast.LENGTH_SHORT).show()

            fun loadCurrentFolder(parentId: String = currentFolderId, refresh: Boolean = false) {
                val u = user ?: return
                scope.launch {
                    isLoading = true
                    try {
                        if (filter == FileFilter.TRASH) {
                            items = api.listTrash()
                        } else {
                            val pid = parentId.ifBlank { u.gdriveFolderId }
                            currentFolderId = pid
                            val (list, crumbs, updatedUser) = api.listFiles(pid, searchQuery, refresh)
                            items = list
                            breadcrumbs = crumbs
                            if (updatedUser != null) user = updatedUser
                        }
                    } catch (e: Exception) {
                        toast("Error: ${e.message}")
                    } finally {
                        isLoading = false
                    }
                }
            }

            fun refreshFoldersCache() {
                scope.launch {
                    try {
                        allFolders = api.listTree(live = false).filter { it.isFolder }
                    } catch (_: Exception) {
                    }
                }
            }

            LaunchedEffect(user?.id) {
                if (user != null && prefs.token.isNotBlank()) {
                    try {
                        val (fresh, freshLogs) = api.fetchMe()
                        user = fresh
                        logs = freshLogs
                        AutoSyncWorker.schedule(this@MainActivity, prefs.wifiOnlySync)
                    } catch (_: Exception) {
                    }
                    loadCurrentFolder(user!!.gdriveFolderId)
                    refreshFoldersCache()
                }
            }

            // Check duplicate for single shared file
            LaunchedEffect(incomingShareFiles.size, user?.id) {
                duplicateHint = null
                if (incomingShareFiles.size == 1 && user != null) {
                    val f = incomingShareFiles[0]
                    try {
                        val dup = api.checkDuplicate(f.originalName, f.size)
                        if (dup != null) duplicateHint = dup.relPath.ifBlank { dup.name }
                    } catch (_: Exception) {
                    }
                    if (allFolders.isEmpty()) refreshFoldersCache()
                }
            }

            MyProCloudTheme(isRoshan = isRoshan) {
                when {
                    user == null || prefs.token.isBlank() -> {
                        LoginScreen(
                            initialServerUrl = prefs.serverUrl,
                            isLoading = loginLoading,
                            errorText = loginError,
                            onLogin = { srv, uname, pw ->
                                scope.launch {
                                    loginLoading = true
                                    loginError = ""
                                    try {
                                        prefs.serverUrl = srv
                                        val (_, loggedUser) = api.login(uname, pw)
                                        user = loggedUser
                                        currentFolderId = loggedUser.gdriveFolderId
                                        AutoSyncWorker.schedule(this@MainActivity, prefs.wifiOnlySync)
                                        toast("Welcome, ${loggedUser.displayName.ifBlank { loggedUser.username }}")
                                    } catch (e: Exception) {
                                        loginError = e.message ?: "Login failed"
                                    } finally {
                                        loginLoading = false
                                    }
                                }
                            }
                        )
                    }

                    isLocked -> {
                        PinLockScreen(
                            expectedHash = prefs.pinHash,
                            onUnlocked = { isLocked = false }
                        )
                    }

                    showScannerState.value -> {
                        ScannerScreen(
                            pages = scannedPages.toList(),
                            onUpdatePage = { idx, updated ->
                                if (idx in scannedPages.indices) scannedPages[idx] = updated
                            },
                            onRemovePage = { idx ->
                                if (idx in scannedPages.indices) scannedPages.removeAt(idx)
                            },
                            onAddFromCamera = { launchCamera() },
                            onAddFromGallery = { pickScanGalleryLauncher.launch("image/*") },
                            onCancel = {
                                scannedPages.clear()
                                showScannerState.value = false
                            },
                            onFinished = { outputFiles ->
                                scannedPages.clear()
                                showScannerState.value = false
                                incomingShareFiles.clear()
                                incomingShareFiles.addAll(outputFiles)
                            }
                        )
                    }

                    incomingShareFiles.isNotEmpty() -> {
                        val u = user!!
                        UploadShareDialog(
                            files = incomingShareFiles.toList(),
                            rootId = u.gdriveFolderId,
                            rootName = u.displayName.ifBlank { u.username },
                            currentFolderId = currentFolderId.ifBlank { u.gdriveFolderId },
                            allFolders = allFolders,
                            recentLocations = prefs.getRecentLocations(),
                            duplicateHint = duplicateHint,
                            onCreateFolder = { pid, name ->
                                try {
                                    val created = api.createFolder(pid, name)
                                    allFolders = allFolders + created
                                    created
                                } catch (e: Exception) {
                                    toast("Error: ${e.message}")
                                    null
                                }
                            },
                            onCancel = {
                                incomingShareFiles.forEach { it.tempFile.delete() }
                                incomingShareFiles.clear()
                            },
                            onConfirmUpload = { chosenNames, targetLoc ->
                                val batch = incomingShareFiles.toList()
                                incomingShareFiles.clear()
                                prefs.addRecentLocation(targetLoc)
                                scope.launch {
                                    var ok = 0
                                    batch.forEachIndexed { idx, pf ->
                                        statusBanner = "Uploading ${idx + 1}/${batch.size}: ${chosenNames[idx]}..."
                                        try {
                                            api.uploadFile(
                                                file = pf.tempFile,
                                                uploadName = chosenNames[idx],
                                                mime = pf.mime,
                                                parentId = targetLoc.id,
                                                cloudOnly = u.autoCloudOnly
                                            )
                                            ok++
                                        } catch (e: Exception) {
                                            toast("Failed ${chosenNames[idx]}: ${e.message}")
                                        } finally {
                                            pf.tempFile.delete()
                                        }
                                    }
                                    statusBanner = ""
                                    toast("Uploaded $ok/${batch.size} to myProCloud")
                                    loadCurrentFolder(currentFolderId)
                                }
                            }
                        )
                    }

                    showDeviceExplorer -> {
                        DeviceFileExplorerScreen(
                            initialSkipWhatsApp = prefs.skipWhatsApp,
                            onBack = { showDeviceExplorer = false; loadCurrentFolder(currentFolderId) },
                            onUploadOneAndReplace = { devFile ->
                                try {
                                    val item = api.uploadFile(
                                        file = devFile.file,
                                        uploadName = devFile.name,
                                        mime = devFile.mime,
                                        relativePath = devFile.relPath,
                                        cloudOnly = true
                                    )
                                    if (item.gdriveFileId.isNotBlank()) {
                                        DeviceScanner.saveThumbnailAndDeleteOriginal(devFile)
                                        true
                                    } else false
                                } catch (e: Exception) {
                                    toast("Upload failed: ${e.message}")
                                    false
                                }
                            },
                            onUploadBulkAndReplace = { batch, onProgress ->
                                val sem = Semaphore(4)
                                var done = 0
                                var ok = 0
                                var deleted = 0
                                coroutineScope {
                                    batch.map { devFile ->
                                        async {
                                            sem.withPermit {
                                                try {
                                                    val item = api.uploadFile(
                                                        file = devFile.file,
                                                        uploadName = devFile.name,
                                                        mime = devFile.mime,
                                                        relativePath = devFile.relPath,
                                                        cloudOnly = true
                                                    )
                                                    if (item.gdriveFileId.isNotBlank()) {
                                                        ok++
                                                        if (DeviceScanner.saveThumbnailAndDeleteOriginal(devFile)) deleted++
                                                    }
                                                } catch (_: Exception) {
                                                } finally {
                                                    done++
                                                    onProgress(done, batch.size)
                                                }
                                            }
                                        }
                                    }.awaitAll()
                                }
                                Pair(ok, deleted)
                            },
                            onMessage = { toast(it) }
                        )
                    }

                    else -> {
                        val u = user!!
                        ExplorerScreen(
                            user = u,
                            items = items,
                            breadcrumbs = breadcrumbs,
                            filter = filter,
                            sortOrder = sortOrder,
                            isGrid = isGrid,
                            isLoading = isLoading,
                            statusBanner = statusBanner,
                            searchQuery = searchQuery,
                            isRoshan = isRoshan,
                            onSearchChange = { q ->
                                searchQuery = q
                                loadCurrentFolder(currentFolderId)
                            },
                            onFilterChange = { f ->
                                filter = f
                                loadCurrentFolder(currentFolderId)
                            },
                            onSortChange = { sortOrder = it },
                            onToggleView = {
                                isGrid = !isGrid
                                prefs.isGridView = isGrid
                            },
                            onToggleTheme = {
                                isRoshan = !isRoshan
                                prefs.isRoshanTheme = isRoshan
                            },
                            onNavigateFolder = { pid ->
                                searchQuery = ""
                                filter = FileFilter.ALL
                                loadCurrentFolder(pid)
                            },
                            onRefresh = { loadCurrentFolder(currentFolderId, refresh = true); refreshFoldersCache() },
                            onNewFolder = { showNewFolderDialog = true },
                            onPickUpload = { pickFilesLauncher.launch(arrayOf("*/*")) },
                            onCamera = {
                                showScannerState.value = true
                            },
                            onOpenDeviceExplorer = { showDeviceExplorer = true },
                            onOpenStorage = {
                                showStorageDialog = true
                                scope.launch {
                                    try { storageStats = api.getStorageStats() } catch (_: Exception) {}
                                }
                            },
                            onOpenSettings = { showSettingsDialog = true },
                            onLockNow = if (prefs.pinHash.isNotBlank()) ({ isLocked = true }) else null,
                            onLogout = {
                                scope.launch {
                                    api.logout()
                                    user = null
                                    items = emptyList()
                                    breadcrumbs = emptyList()
                                    isLocked = false
                                }
                            },
                            onItemOpen = { it ->
                                if (it.isFolder) loadCurrentFolder(it.gdriveFileId)
                                else previewTarget = it
                            },
                            onItemDownload = { it ->
                                startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(it.downloadUrl)))
                            },
                            onItemPin = { it ->
                                scope.launch {
                                    try {
                                        api.setPinned(it.gdriveFileId, !it.pinned)
                                        toast(if (!it.pinned) "📌 Pinned offline favorite" else "Unpinned")
                                        loadCurrentFolder(currentFolderId)
                                    } catch (e: Exception) { toast("Error: ${e.message}") }
                                }
                            },
                            onItemToggleCloudOnly = { it ->
                                scope.launch {
                                    try {
                                        api.setCloudOnly(it.gdriveFileId, !it.cloudOnly)
                                        toast(if (!it.cloudOnly) "☁️ Set to Cloud Only" else "💾 Restored Local")
                                        loadCurrentFolder(currentFolderId)
                                    } catch (e: Exception) { toast("Error: ${e.message}") }
                                }
                            },
                            onItemRename = { renameTarget = it },
                            onItemDelete = { it ->
                                scope.launch {
                                    try {
                                        val isTrash = filter == FileFilter.TRASH
                                        api.deleteItem(it.gdriveFileId, permanent = isTrash)
                                        toast(if (isTrash) "Deleted permanently" else "Moved to Trash")
                                        loadCurrentFolder(currentFolderId)
                                    } catch (e: Exception) { toast("Error: ${e.message}") }
                                }
                            },
                            onItemUntrash = { it ->
                                scope.launch {
                                    try {
                                        api.untrashItem(it.gdriveFileId)
                                        toast("↩ Restored \"${it.name}\"")
                                        loadCurrentFolder(currentFolderId)
                                    } catch (e: Exception) { toast("Error: ${e.message}") }
                                }
                            }
                        )
                    }
                }

                // New Folder Dialog
                if (showNewFolderDialog) {
                    var fname by remember { mutableStateOf("") }
                    AlertDialog(
                        onDismissRequest = { showNewFolderDialog = false },
                        title = { Text("New Folder") },
                        text = {
                            OutlinedTextField(value = fname, onValueChange = { fname = it }, label = { Text("Folder name") }, singleLine = true)
                        },
                        confirmButton = {
                            Button(
                                onClick = {
                                    val n = fname.trim()
                                    showNewFolderDialog = false
                                    if (n.isNotBlank()) scope.launch {
                                        try {
                                            api.createFolder(currentFolderId, n)
                                            toast("Folder created")
                                            loadCurrentFolder(currentFolderId)
                                            refreshFoldersCache()
                                        } catch (e: Exception) { toast("Error: ${e.message}") }
                                    }
                                },
                                enabled = fname.isNotBlank()
                            ) { Text("Create") }
                        },
                        dismissButton = { TextButton(onClick = { showNewFolderDialog = false }) { Text("Cancel") } }
                    )
                }

                // Rename Dialog
                renameTarget?.let { target ->
                    var nextName by remember(target) { mutableStateOf(target.name) }
                    AlertDialog(
                        onDismissRequest = { renameTarget = null },
                        title = { Text("Rename") },
                        text = {
                            OutlinedTextField(value = nextName, onValueChange = { nextName = it }, singleLine = true)
                        },
                        confirmButton = {
                            Button(
                                onClick = {
                                    val n = nextName.trim()
                                    renameTarget = null
                                    if (n.isNotBlank() && n != target.name) scope.launch {
                                        try {
                                            api.renameItem(target.gdriveFileId, n)
                                            toast("Renamed")
                                            loadCurrentFolder(currentFolderId)
                                        } catch (e: Exception) { toast("Error: ${e.message}") }
                                    }
                                },
                                enabled = nextName.isNotBlank()
                            ) { Text("Save") }
                        },
                        dismissButton = { TextButton(onClick = { renameTarget = null }) { Text("Cancel") } }
                    )
                }

                // Full-Page Bleeding Cloud Preview Overlay
                previewTarget?.let { item ->
                    FullScreenPreviewScreen(
                        name = item.name,
                        mime = item.mime,
                        size = item.size,
                        remoteUrl = if (item.mime.startsWith("image/") || item.mime.startsWith("video/")) item.previewUrl else item.downloadUrl,
                        subtitle = if (item.cloudOnly) "☁️ Cloud Only" else "💾 Local + Cloud",
                        onClose = { previewTarget = null }
                    )
                }

                // Storage / Keep-Last-N Dialog
                if (showStorageDialog) {
                    val p = LocalMpcPalette.current
                    var keepCount by remember(storageStats) { mutableStateOf((storageStats?.keepLocalCount ?: user?.keepLocalCount ?: 100).toString()) }
                    AlertDialog(
                        onDismissRequest = { showStorageDialog = false },
                        title = { Text("📱 Storage & Keep-Last-N") },
                        text = {
                            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                                storageStats?.let { s ->
                                    Text(
                                        "Total: ${s.totalFiles} files · Kept Local: ${s.localFiles} (${FileHelpers.formatBytes(s.localBytes)})\nCloud Only: ${s.cloudOnlyFiles} (Saved ${FileHelpers.formatBytes(s.savedBytes)})",
                                        fontSize = 12.sp,
                                        color = p.muted
                                    )
                                }
                                OutlinedTextField(
                                    value = keepCount,
                                    onValueChange = { keepCount = it.filter { ch -> ch.isDigit() } },
                                    label = { Text("Keep newest N files locally (0 = All Cloud)") },
                                    singleLine = true,
                                    modifier = Modifier.fillMaxWidth()
                                )
                                Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                                    listOf(0, 50, 100, 150).forEach { n ->
                                        OutlinedButton(
                                            onClick = { keepCount = n.toString() },
                                            contentPadding = PaddingValues(horizontal = 8.dp, vertical = 2.dp),
                                            modifier = Modifier.height(30.dp)
                                        ) { Text("$n", fontSize = 11.sp) }
                                    }
                                }
                            }
                        },
                        confirmButton = {
                            Button(onClick = {
                                val v = keepCount.toIntOrNull() ?: 100
                                showStorageDialog = false
                                scope.launch {
                                    try {
                                        val s = api.applyRetention(v)
                                        storageStats = s
                                        user = prefs.userProfile
                                        toast("Updated: keeping newest $v files locally")
                                        loadCurrentFolder(currentFolderId)
                                    } catch (e: Exception) { toast("Error: ${e.message}") }
                                }
                            }) { Text("Apply & Free Space") }
                        },
                        dismissButton = { TextButton(onClick = { showStorageDialog = false }) { Text("Close") } }
                    )
                }

                // Settings, Permanent Auto-Sync Folders & Activity Log Dialog
                if (showSettingsDialog) {
                    val p = LocalMpcPalette.current
                    var wifiOnly by remember { mutableStateOf(prefs.wifiOnlySync) }
                    var skipWa by remember { mutableStateOf(prefs.skipWhatsApp) }
                    var newPin by remember { mutableStateOf("") }
                    var syncFolders by remember { mutableStateOf(prefs.getSyncFolders()) }
                    var customPath by remember { mutableStateOf("") }
                    val extRoot = android.os.Environment.getExternalStorageDirectory().absolutePath

                    fun updateFolders(next: List<PermanentSyncFolder>) {
                        syncFolders = next
                        prefs.saveSyncFolders(next)
                    }

                    AlertDialog(
                        onDismissRequest = { showSettingsDialog = false },
                        title = { Text("⚙️ Settings & Auto-Sync") },
                        text = {
                            LazyColumn(
                                modifier = Modifier.fillMaxWidth().heightIn(max = 420.dp),
                                verticalArrangement = Arrangement.spacedBy(10.dp)
                            ) {
                                item {
                                    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.SpaceBetween, modifier = Modifier.fillMaxWidth()) {
                                        Text("Background Sync: Wi-Fi Only", fontSize = 13.sp)
                                        Switch(checked = wifiOnly, onCheckedChange = {
                                            wifiOnly = it
                                            prefs.wifiOnlySync = it
                                            AutoSyncWorker.schedule(this@MainActivity, it)
                                        })
                                    }
                                }
                                item {
                                    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.SpaceBetween, modifier = Modifier.fillMaxWidth()) {
                                        Text("Default: Skip WhatsApp Folders", fontSize = 13.sp)
                                        Switch(checked = skipWa, onCheckedChange = {
                                            skipWa = it
                                            prefs.skipWhatsApp = it
                                        })
                                    }
                                }
                                item { HorizontalDivider() }
                                item {
                                    Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                                        Row(
                                            modifier = Modifier.fillMaxWidth(),
                                            horizontalArrangement = Arrangement.SpaceBetween,
                                            verticalAlignment = Alignment.CenterVertically
                                        ) {
                                            Text("📁 Permanent Auto-Sync Folders", fontWeight = FontWeight.Bold, fontSize = 13.sp, color = p.accent)
                                            TextButton(
                                                onClick = {
                                                    AutoSyncWorker.runNow(this@MainActivity)
                                                    toast("Auto-sync started in background")
                                                },
                                                contentPadding = PaddingValues(horizontal = 6.dp, vertical = 0.dp)
                                            ) { Text("Sync Now", fontSize = 11.sp, fontWeight = FontWeight.Bold) }
                                        }
                                        Text(
                                            "Files in these folders auto-upload to ProDrive. Enable \"Thumbnail & Delete\" to keep only a tiny .thumb.jpg and delete the original after upload.",
                                            fontSize = 11.sp,
                                            color = p.muted
                                        )
                                        val presets = listOf(
                                            "Camera" to "$extRoot/DCIM/Camera",
                                            "Download" to "$extRoot/Download",
                                            "Documents" to "$extRoot/Documents",
                                            "Pictures" to "$extRoot/Pictures",
                                            "Screenshots" to "$extRoot/Pictures/Screenshots"
                                        )
                                        Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                                            presets.take(3).forEach { (label, path) ->
                                                val added = syncFolders.any { it.path == path }
                                                OutlinedButton(
                                                    onClick = {
                                                        if (!added) updateFolders(syncFolders + PermanentSyncFolder(path, label, enabled = true, cloudOnlyDelete = false))
                                                    },
                                                    enabled = !added,
                                                    contentPadding = PaddingValues(horizontal = 6.dp, vertical = 2.dp),
                                                    modifier = Modifier.height(28.dp)
                                                ) { Text(if (added) "✓ $label" else "+ $label", fontSize = 10.sp) }
                                            }
                                        }
                                        Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                                            presets.drop(3).forEach { (label, path) ->
                                                val added = syncFolders.any { it.path == path }
                                                OutlinedButton(
                                                    onClick = {
                                                        if (!added) updateFolders(syncFolders + PermanentSyncFolder(path, label, enabled = true, cloudOnlyDelete = false))
                                                    },
                                                    enabled = !added,
                                                    contentPadding = PaddingValues(horizontal = 6.dp, vertical = 2.dp),
                                                    modifier = Modifier.height(28.dp)
                                                ) { Text(if (added) "✓ $label" else "+ $label", fontSize = 10.sp) }
                                            }
                                        }
                                        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                                            OutlinedTextField(
                                                value = customPath,
                                                onValueChange = { customPath = it },
                                                label = { Text("Custom folder path", fontSize = 11.sp) },
                                                singleLine = true,
                                                modifier = Modifier.weight(1f)
                                            )
                                            Button(
                                                onClick = {
                                                    val raw = customPath.trim().trimEnd('/')
                                                    if (raw.isNotBlank()) {
                                                        val full = if (raw.startsWith("/")) raw else "$extRoot/$raw"
                                                        if (syncFolders.none { it.path == full }) {
                                                            updateFolders(syncFolders + PermanentSyncFolder(full, full.substringAfterLast('/'), enabled = true, cloudOnlyDelete = false))
                                                        }
                                                        customPath = ""
                                                    }
                                                },
                                                enabled = customPath.isNotBlank(),
                                                contentPadding = PaddingValues(horizontal = 10.dp, vertical = 2.dp),
                                                modifier = Modifier.height(36.dp)
                                            ) { Text("Add", fontSize = 11.sp) }
                                        }
                                    }
                                }
                                if (syncFolders.isEmpty()) {
                                    item {
                                        Text(
                                            "No permanent folders added yet. Tap a button above (e.g. + Camera or + Download) to start.",
                                            fontSize = 11.sp,
                                            color = p.muted
                                        )
                                    }
                                } else {
                                    items(syncFolders, key = { it.path }) { folderCfg ->
                                        Column(
                                            modifier = Modifier
                                                .fillMaxWidth()
                                                .clip(RoundedCornerShape(10.dp))
                                                .background(p.surface)
                                                .border(1.dp, p.border, RoundedCornerShape(10.dp))
                                                .padding(8.dp),
                                            verticalArrangement = Arrangement.spacedBy(4.dp)
                                        ) {
                                            Row(
                                                modifier = Modifier.fillMaxWidth(),
                                                verticalAlignment = Alignment.CenterVertically,
                                                horizontalArrangement = Arrangement.SpaceBetween
                                            ) {
                                                Column(modifier = Modifier.weight(1f)) {
                                                    Text("📁 ${folderCfg.label}", fontSize = 12.sp, fontWeight = FontWeight.Bold, color = p.text)
                                                    Text(folderCfg.path.removePrefix("$extRoot/"), fontSize = 10.sp, color = p.muted, maxLines = 1)
                                                }
                                                TextButton(
                                                    onClick = { updateFolders(syncFolders.filterNot { it.path == folderCfg.path }) },
                                                    contentPadding = PaddingValues(horizontal = 6.dp, vertical = 0.dp)
                                                ) { Text("Remove", fontSize = 10.sp, color = p.red) }
                                            }
                                            Row(
                                                modifier = Modifier.fillMaxWidth(),
                                                verticalAlignment = Alignment.CenterVertically,
                                                horizontalArrangement = Arrangement.SpaceBetween
                                            ) {
                                                Text("Auto-sync enabled", fontSize = 11.sp, color = p.text)
                                                Switch(
                                                    checked = folderCfg.enabled,
                                                    onCheckedChange = { checked ->
                                                        updateFolders(syncFolders.map {
                                                            if (it.path == folderCfg.path) it.copy(enabled = checked) else it
                                                        })
                                                    }
                                                )
                                            }
                                            Row(
                                                modifier = Modifier.fillMaxWidth(),
                                                verticalAlignment = Alignment.CenterVertically,
                                                horizontalArrangement = Arrangement.SpaceBetween
                                            ) {
                                                Text("Make thumbnail & delete original", fontSize = 11.sp, color = p.text)
                                                Switch(
                                                    checked = folderCfg.cloudOnlyDelete,
                                                    onCheckedChange = { checked ->
                                                        updateFolders(syncFolders.map {
                                                            if (it.path == folderCfg.path) it.copy(cloudOnlyDelete = checked) else it
                                                        })
                                                    }
                                                )
                                            }
                                        }
                                    }
                                }
                                item { HorizontalDivider() }
                                item {
                                    Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                                        OutlinedTextField(
                                            value = newPin,
                                            onValueChange = { if (it.length <= 6) newPin = it.filter { ch -> ch.isDigit() } },
                                            label = { Text(if (prefs.pinHash.isBlank()) "Set App Lock PIN (4-6 digits)" else "Change App Lock PIN") },
                                            singleLine = true,
                                            modifier = Modifier.fillMaxWidth()
                                        )
                                        Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                                            Button(
                                                onClick = {
                                                    if (newPin.length in 4..6) {
                                                        prefs.pinHash = FileHelpers.sha256("mpc-pin:$newPin")
                                                        newPin = ""
                                                        toast("PIN Lock enabled")
                                                    }
                                                },
                                                enabled = newPin.length in 4..6,
                                                modifier = Modifier.height(34.dp),
                                                contentPadding = PaddingValues(horizontal = 10.dp, vertical = 2.dp)
                                            ) { Text("Save PIN", fontSize = 12.sp) }
                                            if (prefs.pinHash.isNotBlank()) {
                                                OutlinedButton(
                                                    onClick = { prefs.pinHash = ""; toast("PIN removed") },
                                                    modifier = Modifier.height(34.dp),
                                                    contentPadding = PaddingValues(horizontal = 10.dp, vertical = 2.dp)
                                                ) { Text("Remove PIN", fontSize = 12.sp) }
                                            }
                                        }
                                    }
                                }
                                if (logs.isNotEmpty()) {
                                    item { Text("Recent Activity", fontWeight = FontWeight.Bold, fontSize = 12.sp) }
                                    items(logs.take(8)) { l ->
                                        Text(
                                            "${l.action}: ${l.detail}",
                                            fontSize = 11.sp,
                                            color = p.muted,
                                            modifier = Modifier
                                                .fillMaxWidth()
                                                .clip(RoundedCornerShape(6.dp))
                                                .background(p.surface)
                                                .padding(6.dp)
                                        )
                                    }
                                }
                            }
                        },
                        confirmButton = { TextButton(onClick = { showSettingsDialog = false }) { Text("Done") } }
                    )
                }
            }
        }
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        handleShareIntent(intent)
    }

    private fun handleShareIntent(intent: Intent?) {
        if (intent == null) return
        val action = intent.action ?: return
        val uris = mutableListOf<Uri>()
        when (action) {
            Intent.ACTION_SEND -> {
                val uri = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                    intent.getParcelableExtra(Intent.EXTRA_STREAM, Uri::class.java)
                } else {
                    @Suppress("DEPRECATION")
                    intent.getParcelableExtra(Intent.EXTRA_STREAM)
                }
                if (uri != null) uris.add(uri)
            }
            Intent.ACTION_SEND_MULTIPLE -> {
                val list = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                    intent.getParcelableArrayListExtra(Intent.EXTRA_STREAM, Uri::class.java)
                } else {
                    @Suppress("DEPRECATION")
                    intent.getParcelableArrayListExtra(Intent.EXTRA_STREAM)
                }
                if (!list.isNullOrEmpty()) uris.addAll(list)
            }
        }
        if (uris.isNotEmpty()) {
            val copied = uris.mapNotNull { FileHelpers.copyUriToTempFile(this, it) }
            if (copied.isNotEmpty()) {
                incomingShareFiles.clear()
                incomingShareFiles.addAll(copied)
            }
        }
    }

    override fun onSaveInstanceState(outState: Bundle) {
        super.onSaveInstanceState(outState)
        pendingCameraFile?.absolutePath?.let { outState.putString("pending_cam_path", it) }
    }

    override fun onRestoreInstanceState(savedInstanceState: Bundle) {
        super.onRestoreInstanceState(savedInstanceState)
        val saved = savedInstanceState.getString("pending_cam_path")
        if (!saved.isNullOrBlank()) {
            val f = File(saved)
            if (f.exists() || f.parentFile?.exists() == true) pendingCameraFile = f
        }
    }

    private fun launchCamera() {
        val granted = ContextCompat.checkSelfPermission(this, Manifest.permission.CAMERA) ==
            PackageManager.PERMISSION_GRANTED
        if (!granted) {
            cameraPermissionLauncher.launch(Manifest.permission.CAMERA)
            return
        }
        launchCameraInternal()
    }

    private fun launchCameraInternal() {
        try {
            val dir = File(cacheDir, "camera").apply { mkdirs() }
            val file = File(dir, "Photo_${System.currentTimeMillis()}.jpg")
            pendingCameraFile = file
            val uri = FileProvider.getUriForFile(this, "$packageName.fileprovider", file)
            takePictureLauncher.launch(uri)
        } catch (e: Exception) {
            pendingCameraFile = null
            Toast.makeText(
                this,
                "Could not open camera: ${e.message ?: "No camera app available"}",
                Toast.LENGTH_LONG
            ).show()
        }
    }
}
