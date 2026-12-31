package com.whatanagent.myprocloud.data

import android.content.Context
import org.json.JSONArray
import org.json.JSONObject

class PrefsStore(context: Context) {
    private val prefs = context.getSharedPreferences("myprocloud_prefs", Context.MODE_PRIVATE)

    var serverUrl: String
        get() = (prefs.getString("server_url", DEFAULT_SERVER) ?: DEFAULT_SERVER).trimEnd('/')
        set(value) = prefs.edit().putString("server_url", value.trim().trimEnd('/')).apply()

    var token: String
        get() = prefs.getString("token", "") ?: ""
        set(value) = prefs.edit().putString("token", value).apply()

    var isRoshanTheme: Boolean
        get() = prefs.getBoolean("theme_roshan", true) // Default: Light Beige Golden ("Roshan")
        set(value) = prefs.edit().putBoolean("theme_roshan", value).apply()

    var isGridView: Boolean
        get() = prefs.getBoolean("grid_view", false)
        set(value) = prefs.edit().putBoolean("grid_view", value).apply()

    var skipWhatsApp: Boolean
        get() = prefs.getBoolean("skip_whatsapp", true)
        set(value) = prefs.edit().putBoolean("skip_whatsapp", value).apply()

    var wifiOnlySync: Boolean
        get() = prefs.getBoolean("wifi_only", true)
        set(value) = prefs.edit().putBoolean("wifi_only", value).apply()

    var pinHash: String
        get() = prefs.getString("pin_hash", "") ?: ""
        set(value) = prefs.edit().putString("pin_hash", value).apply()

    var userProfile: UserProfile?
        get() {
            val raw = prefs.getString("user_json", "") ?: ""
            if (raw.isBlank()) return null
            return try {
                val o = JSONObject(raw)
                UserProfile(
                    id = o.optInt("id"),
                    username = o.optString("username"),
                    displayName = o.optString("display_name"),
                    driveId = o.optInt("drive_id", 1),
                    gdriveFolderId = o.optString("gdrive_folder_id"),
                    quotaGb = o.optDouble("quota_gb", 0.0),
                    autoCloudOnly = o.optBoolean("auto_cloud_only", false),
                    keepLocalCount = o.optInt("keep_local_count", 100),
                    status = o.optString("status", "active"),
                    filesCount = o.optInt("files_count", 0),
                    foldersCount = o.optInt("folders_count", 0),
                    bytesUsed = o.optLong("bytes_used", 0L)
                )
            } catch (e: Exception) {
                null
            }
        }
        set(value) {
            if (value == null) {
                prefs.edit().remove("user_json").apply()
            } else {
                val o = JSONObject()
                    .put("id", value.id)
                    .put("username", value.username)
                    .put("display_name", value.displayName)
                    .put("drive_id", value.driveId)
                    .put("gdrive_folder_id", value.gdriveFolderId)
                    .put("quota_gb", value.quotaGb)
                    .put("auto_cloud_only", value.autoCloudOnly)
                    .put("keep_local_count", value.keepLocalCount)
                    .put("status", value.status)
                    .put("files_count", value.filesCount)
                    .put("folders_count", value.foldersCount)
                    .put("bytes_used", value.bytesUsed)
                prefs.edit().putString("user_json", o.toString()).apply()
            }
        }

    fun getRecentLocations(): List<RecentLocation> {
        val raw = prefs.getString("recent_locs", "[]") ?: "[]"
        return try {
            val arr = JSONArray(raw)
            buildList {
                for (i in 0 until arr.length()) {
                    val o = arr.getJSONObject(i)
                    add(
                        RecentLocation(
                            id = o.optString("id"),
                            label = o.optString("label"),
                            path = o.optString("path")
                        )
                    )
                }
            }
        } catch (e: Exception) {
            emptyList()
        }
    }

    fun addRecentLocation(loc: RecentLocation) {
        if (loc.id.isBlank()) return
        val next = listOf(loc) + getRecentLocations().filter { it.id != loc.id }
        val arr = JSONArray()
        next.take(4).forEach {
            arr.put(JSONObject().put("id", it.id).put("label", it.label).put("path", it.path))
        }
        prefs.edit().putString("recent_locs", arr.toString()).apply()
    }

    fun getSyncFolders(): List<PermanentSyncFolder> {
        val raw = prefs.getString("sync_folders_json", "[]") ?: "[]"
        return try {
            val arr = JSONArray(raw)
            buildList {
                for (i in 0 until arr.length()) {
                    val o = arr.getJSONObject(i)
                    val path = o.optString("path").trim()
                    if (path.isNotBlank()) {
                        add(
                            PermanentSyncFolder(
                                path = path,
                                label = o.optString("label").ifBlank { path.substringAfterLast('/') },
                                enabled = o.optBoolean("enabled", true),
                                cloudOnlyDelete = o.optBoolean("cloud_only_delete", false)
                            )
                        )
                    }
                }
            }
        } catch (_: Exception) {
            emptyList()
        }
    }

    fun saveSyncFolders(list: List<PermanentSyncFolder>) {
        val arr = JSONArray()
        list.forEach {
            arr.put(
                JSONObject()
                    .put("path", it.path)
                    .put("label", it.label)
                    .put("enabled", it.enabled)
                    .put("cloud_only_delete", it.cloudOnlyDelete)
            )
        }
        prefs.edit().putString("sync_folders_json", arr.toString()).apply()
    }

    fun isFileSynced(key: String): Boolean {
        val set = prefs.getStringSet("synced_keys", emptySet()) ?: emptySet()
        return key in set
    }

    fun markFileSynced(key: String) {
        val next = (prefs.getStringSet("synced_keys", emptySet()) ?: emptySet()).toMutableSet()
        next.add(key)
        // Keep bounded so prefs never bloat
        val trimmed = if (next.size > 4000) next.toList().takeLast(3000).toSet() else next
        prefs.edit().putStringSet("synced_keys", trimmed).apply()
    }

    fun clearSession() {
        prefs.edit().remove("token").remove("user_json").apply()
    }

    companion object {
        const val DEFAULT_SERVER = "https://whatanagent.duckdns.org"
    }
}
