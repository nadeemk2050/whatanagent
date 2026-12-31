package com.whatanagent.myprocloud

import android.app.Application
import com.whatanagent.myprocloud.data.PrefsStore
import com.whatanagent.myprocloud.sync.AutoSyncWorker

class MyProCloudApp : Application() {
    override fun onCreate() {
        super.onCreate()
        val prefs = PrefsStore(this)
        if (prefs.token.isNotBlank()) {
            AutoSyncWorker.schedule(this, prefs.wifiOnlySync)
        }
    }
}
