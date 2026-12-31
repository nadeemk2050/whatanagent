package com.whatanagent.myprocloud.sync

import android.content.Context
import android.os.Environment
import androidx.work.Constraints
import androidx.work.CoroutineWorker
import androidx.work.ExistingPeriodicWorkPolicy
import androidx.work.NetworkType
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.PeriodicWorkRequestBuilder
import androidx.work.WorkManager
import androidx.work.WorkerParameters
import com.whatanagent.myprocloud.data.LocalDeviceFile
import com.whatanagent.myprocloud.data.MyProCloudApi
import com.whatanagent.myprocloud.data.PrefsStore
import com.whatanagent.myprocloud.util.FileHelpers
import java.io.File
import java.util.concurrent.TimeUnit

/**
 * Lightweight background WorkManager job:
 * 0 MB RAM while idle. Wakes periodically (or on-demand via runNow) to:
 * 1) Sync all user-configured Permanent Auto-Sync Folders to ProDrive
 * 2) Optionally save lightweight .thumb.jpg stubs & delete originals after confirmed upload
 * 3) Refresh session state and enforce rolling Keep-Last-N retention
 */
class AutoSyncWorker(
    appContext: Context,
    params: WorkerParameters
) : CoroutineWorker(appContext, params) {

    override suspend fun doWork(): Result {
        val prefs = PrefsStore(applicationContext)
        if (prefs.token.isBlank()) return Result.success()
        val api = MyProCloudApi(prefs)
        val rootPath = Environment.getExternalStorageDirectory().absolutePath

        return try {
            val (user, _) = api.fetchMe()

            // 1. Sync configured Permanent Auto-Sync Folders
            val folders = prefs.getSyncFolders().filter { it.enabled }
            for (cfg in folders) {
                val dir = File(cfg.path)
                if (!dir.exists() || !dir.isDirectory) continue
                val files = dir.walkTopDown()
                    .maxDepth(4)
                    .filter { f ->
                        f.isFile &&
                            !f.name.startsWith(".") &&
                            !f.name.lowercase().endsWith(".thumb.jpg") &&
                            f.length() > 0
                    }
                    .take(60)
                    .toList()

                for (f in files) {
                    val key = "${f.absolutePath}|${f.length()}|${f.lastModified()}"
                    if (!cfg.cloudOnlyDelete && prefs.isFileSynced(key)) continue
                    val relPath = f.absolutePath
                        .removePrefix(rootPath)
                        .trimStart('/')
                    val mime = FileHelpers.mimeFromName(f.name)
                    val devFile = LocalDeviceFile(
                        id = f.absolutePath,
                        name = f.name,
                        folder = f.parentFile?.name ?: cfg.label,
                        relPath = relPath,
                        size = f.length(),
                        mime = mime,
                        category = "other",
                        file = f
                    )
                    try {
                        val uploaded = api.uploadFile(
                            file = f,
                            uploadName = f.name,
                            mime = mime,
                            relativePath = relPath,
                            cloudOnly = cfg.cloudOnlyDelete
                        )
                        if (uploaded.gdriveFileId.isNotBlank()) {
                            prefs.markFileSynced(key)
                            if (cfg.cloudOnlyDelete) {
                                DeviceScanner.saveThumbnailAndDeleteOriginal(devFile)
                            }
                        }
                    } catch (_: Exception) {
                        // Skip individual failed file and continue
                    }
                }
            }

            // 2. Enforce rolling Keep-Last-N retention
            api.applyRetention(user.keepLocalCount)
            Result.success()
        } catch (_: Exception) {
            Result.retry()
        }
    }

    companion object {
        private const val WORK_NAME = "myprocloud_periodic_sync"
        private const val ONE_TIME_WORK_NAME = "myprocloud_sync_now"

        fun schedule(context: Context, wifiOnly: Boolean) {
            val constraints = Constraints.Builder()
                .setRequiredNetworkType(if (wifiOnly) NetworkType.UNMETERED else NetworkType.CONNECTED)
                .build()
            val req = PeriodicWorkRequestBuilder<AutoSyncWorker>(15, TimeUnit.MINUTES)
                .setConstraints(constraints)
                .build()
            WorkManager.getInstance(context).enqueueUniquePeriodicWork(
                WORK_NAME,
                ExistingPeriodicWorkPolicy.UPDATE,
                req
            )
        }

        fun runNow(context: Context) {
            val constraints = Constraints.Builder()
                .setRequiredNetworkType(NetworkType.CONNECTED)
                .build()
            val req = OneTimeWorkRequestBuilder<AutoSyncWorker>()
                .setConstraints(constraints)
                .build()
            WorkManager.getInstance(context).enqueueUniqueWork(
                ONE_TIME_WORK_NAME,
                androidx.work.ExistingWorkPolicy.REPLACE,
                req
            )
        }
    }
}
