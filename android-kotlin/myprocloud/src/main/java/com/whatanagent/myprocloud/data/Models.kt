package com.whatanagent.myprocloud.data

import java.io.File

data class UserProfile(
    val id: Int = 0,
    val username: String = "",
    val displayName: String = "",
    val driveId: Int = 1,
    val gdriveFolderId: String = "",
    val quotaGb: Double = 0.0,
    val autoCloudOnly: Boolean = false,
    val keepLocalCount: Int = 100,
    val status: String = "active",
    val filesCount: Int = 0,
    val foldersCount: Int = 0,
    val bytesUsed: Long = 0L
)

data class CloudItem(
    val gdriveFileId: String,
    val parentGdriveId: String,
    val name: String,
    val relPath: String,
    val isFolder: Boolean,
    val mime: String,
    val size: Long,
    val md5: String,
    val modifiedTime: String,
    val cloudOnly: Boolean,
    val pinned: Boolean,
    val hasThumb: Boolean,
    val downloadUrl: String,
    val previewUrl: String,
    val thumbUrl: String
)

data class Breadcrumb(
    val id: String,
    val name: String
)

data class StorageStats(
    val totalFiles: Int = 0,
    val localFiles: Int = 0,
    val cloudOnlyFiles: Int = 0,
    val localBytes: Long = 0L,
    val savedBytes: Long = 0L,
    val totalBytes: Long = 0L,
    val keepLocalCount: Int = 100
)

data class RecentLocation(
    val id: String,
    val label: String,
    val path: String
)

data class LocalDeviceFile(
    val id: String,
    val name: String,
    val folder: String,
    val relPath: String,
    val size: Long,
    val mime: String,
    val category: String,
    val file: File
)

data class PendingUploadFile(
    val tempFile: File,
    val originalName: String,
    val mime: String,
    val size: Long
)

data class SyncLogEntry(
    val action: String,
    val detail: String,
    val source: String,
    val at: Long
)

data class PermanentSyncFolder(
    val path: String,
    val label: String,
    val enabled: Boolean = true,
    val cloudOnlyDelete: Boolean = false
)

enum class FileFilter(val label: String) {
    ALL("All"),
    PINNED("📌 Pinned"),
    PDF("📕 PDF"),
    IMAGE("🖼️ Images"),
    VIDEO("🎬 Video"),
    AUDIO("🎵 Audio"),
    CLOUD("☁️ Cloud"),
    LOCAL("💾 Local"),
    TRASH("🗑️ Trash")
}

enum class SortOrder(val label: String) {
    NEWEST("Newest"),
    NAME("Name A–Z"),
    SIZE("Largest"),
    OLDEST("Oldest")
}

enum class DeviceSortOrder(val label: String) {
    FOLDER("Folder-wise"),
    ALPHA("Alphabet A–Z"),
    SIZE_DESC("Size: Largest"),
    SIZE_ASC("Size: Smallest")
}
