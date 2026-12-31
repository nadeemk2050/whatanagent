package com.whatanagent.myprocloud.sync

import android.content.Context
import androidx.work.Constraints
import androidx.work.CoroutineWorker
import androidx.work.ExistingPeriodicWorkPolicy
import androidx.work.NetworkType
import androidx.work.PeriodicWorkRequestBuilder
import androidx.work.WorkManager
import androidx.work.WorkerParameters
import com.whatanagent.myprocloud.data.MyProCloudApi
import com.whatanagent.myprocloud.data.PrefsStore
import java.util.concurrent.TimeUnit

/**
 * Lightweight background WorkManager job:
 * 0 MB RAM while idle. Wakes periodically to refresh session state and enforce
 * rolling Keep-Last-N retention so mobile storage stays clean automatically.
 */
class AutoSyncWorker(
    appContext: Context,
    params: WorkerParameters
) : CoroutineWorker(appContext, params) {

    override suspend fun doWork(): Result {
        val prefs = PrefsStore(applicationContext)
        if (prefs.token.isBlank()) return Result.success()
        val api = MyProCloudApi(prefs)
        return try {
            val (user, _) = api.fetchMe()
            api.applyRetention(user.keepLocalCount)
            Result.success()
        } catch (_: Exception) {
            Result.retry()
        }
    }

    companion object {
        private const val WORK_NAME = "myprocloud_periodic_sync"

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
    }
}
