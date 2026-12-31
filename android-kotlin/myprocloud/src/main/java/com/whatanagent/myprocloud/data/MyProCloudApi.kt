package com.whatanagent.myprocloud.data

import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.MediaType.Companion.toMediaTypeOrNull
import okhttp3.MultipartBody
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.asRequestBody
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONObject
import java.io.File
import java.net.URLEncoder
import java.util.concurrent.TimeUnit

class MyProCloudApi(private val prefs: PrefsStore) {

    private val client = OkHttpClient.Builder()
        .connectTimeout(25, TimeUnit.SECONDS)
        .readTimeout(120, TimeUnit.SECONDS)
        .writeTimeout(180, TimeUnit.SECONDS)
        .build()

    private val jsonType = "application/json; charset=utf-8".toMediaType()

    private fun base(): String = prefs.serverUrl.trimEnd('/')

    private fun absUrl(pathOrUrl: String): String {
        if (pathOrUrl.startsWith("http://") || pathOrUrl.startsWith("https://")) return pathOrUrl
        return base() + pathOrUrl
    }

    private fun reqBuilder(path: String): Request.Builder {
        val b = Request.Builder()
            .url(base() + path)
            .header("x-myprocloud-source", "android")
        val tok = prefs.token
        if (tok.isNotBlank()) b.header("Authorization", "Bearer $tok")
        return b
    }

    private fun parseUser(o: JSONObject): UserProfile = UserProfile(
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

    private fun parseItem(o: JSONObject): CloudItem = CloudItem(
        gdriveFileId = o.optString("gdrive_file_id"),
        parentGdriveId = o.optString("parent_gdrive_id"),
        name = o.optString("name"),
        relPath = o.optString("rel_path"),
        isFolder = o.optBoolean("is_folder", false),
        mime = o.optString("mime", "application/octet-stream"),
        size = o.optLong("size", 0L),
        md5 = o.optString("md5"),
        modifiedTime = o.optString("modified_time"),
        cloudOnly = o.optBoolean("cloud_only", false),
        pinned = o.optBoolean("pinned", false),
        hasThumb = o.optBoolean("has_thumb", false),
        downloadUrl = absUrl(o.optString("download_url")),
        previewUrl = absUrl(o.optString("preview_url")),
        thumbUrl = absUrl(o.optString("thumb_url"))
    )

    private fun executeJson(req: Request): JSONObject {
        client.newCall(req).execute().use { resp ->
            val body = resp.body?.string() ?: "{}"
            val json = try { JSONObject(body) } catch (e: Exception) { JSONObject() }
            if (!resp.isSuccessful) {
                throw IllegalStateException(json.optString("error").ifBlank { "HTTP ${resp.code}" })
            }
            return json
        }
    }

    suspend fun login(username: String, password: String): Pair<String, UserProfile> = withContext(Dispatchers.IO) {
        val payload = JSONObject().put("username", username.trim()).put("password", password).toString()
        val req = reqBuilder("/myprocloud/api/auth/login")
            .post(payload.toRequestBody(jsonType))
            .build()
        val json = executeJson(req)
        val tok = json.getString("token")
        val user = parseUser(json.getJSONObject("user"))
        prefs.token = tok
        prefs.userProfile = user
        Pair(tok, user)
    }

    suspend fun logout() = withContext(Dispatchers.IO) {
        try {
            val req = reqBuilder("/myprocloud/api/auth/logout")
                .post("{}".toRequestBody(jsonType))
                .build()
            client.newCall(req).execute().close()
        } catch (_: Exception) {
        } finally {
            prefs.clearSession()
        }
    }

    suspend fun fetchMe(): Pair<UserProfile, List<SyncLogEntry>> = withContext(Dispatchers.IO) {
        val json = executeJson(reqBuilder("/myprocloud/api/auth/me").get().build())
        val user = parseUser(json.getJSONObject("user"))
        prefs.userProfile = user
        val logs = mutableListOf<SyncLogEntry>()
        val arr = json.optJSONArray("logs")
        if (arr != null) {
            for (i in 0 until arr.length()) {
                val lo = arr.getJSONObject(i)
                logs.add(
                    SyncLogEntry(
                        action = lo.optString("action"),
                        detail = lo.optString("detail"),
                        source = lo.optString("source"),
                        at = lo.optLong("at")
                    )
                )
            }
        }
        Pair(user, logs)
    }

    suspend fun updateSettings(autoCloudOnly: Boolean? = null, keepLocalCount: Int? = null): UserProfile =
        withContext(Dispatchers.IO) {
            val o = JSONObject()
            if (autoCloudOnly != null) o.put("auto_cloud_only", autoCloudOnly)
            if (keepLocalCount != null) o.put("keep_local_count", keepLocalCount)
            val json = executeJson(
                reqBuilder("/myprocloud/api/auth/me/settings")
                    .post(o.toString().toRequestBody(jsonType))
                    .build()
            )
            val user = parseUser(json.getJSONObject("user"))
            prefs.userProfile = user
            user
        }

    suspend fun listFiles(parentId: String, query: String = "", refresh: Boolean = false):
        Triple<List<CloudItem>, List<Breadcrumb>, UserProfile?> = withContext(Dispatchers.IO) {
        val encParent = URLEncoder.encode(parentId, "UTF-8")
        val encQ = URLEncoder.encode(query, "UTF-8")
        val url = "/myprocloud/api/files/list?parentId=$encParent" +
            (if (query.isNotBlank()) "&q=$encQ" else "") +
            (if (refresh) "&refresh=1" else "")
        val json = executeJson(reqBuilder(url).get().build())
        val items = mutableListOf<CloudItem>()
        val arr = json.optJSONArray("items")
        if (arr != null) for (i in 0 until arr.length()) items.add(parseItem(arr.getJSONObject(i)))
        val crumbs = mutableListOf<Breadcrumb>()
        val cArr = json.optJSONArray("breadcrumbs")
        if (cArr != null) {
            for (i in 0 until cArr.length()) {
                val co = cArr.getJSONObject(i)
                crumbs.add(Breadcrumb(co.optString("id"), co.optString("name")))
            }
        }
        val user = json.optJSONObject("user")?.let { parseUser(it).also { u -> prefs.userProfile = u } }
        Triple(items, crumbs, user)
    }

    suspend fun listTree(live: Boolean = false): List<CloudItem> = withContext(Dispatchers.IO) {
        val json = executeJson(reqBuilder("/myprocloud/api/files/tree?live=${if (live) 1 else 0}").get().build())
        val out = mutableListOf<CloudItem>()
        val arr = json.optJSONArray("items")
        if (arr != null) for (i in 0 until arr.length()) out.add(parseItem(arr.getJSONObject(i)))
        out
    }

    suspend fun listTrash(): List<CloudItem> = withContext(Dispatchers.IO) {
        val json = executeJson(reqBuilder("/myprocloud/api/files/trash").get().build())
        val out = mutableListOf<CloudItem>()
        val arr = json.optJSONArray("items")
        if (arr != null) for (i in 0 until arr.length()) out.add(parseItem(arr.getJSONObject(i)))
        out
    }

    suspend fun createFolder(parentId: String, name: String): CloudItem = withContext(Dispatchers.IO) {
        val payload = JSONObject().put("parentId", parentId).put("name", name.trim()).toString()
        val json = executeJson(reqBuilder("/myprocloud/api/files/folder").post(payload.toRequestBody(jsonType)).build())
        parseItem(json.getJSONObject("item"))
    }

    suspend fun uploadFile(
        file: File,
        uploadName: String,
        mime: String,
        parentId: String = "",
        relativePath: String = "",
        cloudOnly: Boolean = false
    ): CloudItem = withContext(Dispatchers.IO) {
        val bodyBuilder = MultipartBody.Builder().setType(MultipartBody.FORM)
            .addFormDataPart("file", uploadName, file.asRequestBody(mime.toMediaTypeOrNull()))
            .addFormDataPart("cloudOnly", if (cloudOnly) "1" else "0")
        if (relativePath.isNotBlank()) bodyBuilder.addFormDataPart("relativePath", relativePath)
        else if (parentId.isNotBlank()) bodyBuilder.addFormDataPart("parentId", parentId)
        val json = executeJson(
            reqBuilder("/myprocloud/api/files/upload")
                .post(bodyBuilder.build())
                .build()
        )
        parseItem(json.getJSONObject("item"))
    }

    suspend fun renameItem(fileId: String, newName: String): CloudItem = withContext(Dispatchers.IO) {
        val payload = JSONObject().put("name", newName.trim()).toString()
        val json = executeJson(reqBuilder("/myprocloud/api/files/$fileId").patch(payload.toRequestBody(jsonType)).build())
        parseItem(json.getJSONObject("item"))
    }

    suspend fun setCloudOnly(fileId: String, cloudOnly: Boolean) = withContext(Dispatchers.IO) {
        val ep = if (cloudOnly) "/myprocloud/api/files/$fileId/cloud-only" else "/myprocloud/api/files/$fileId/restore"
        executeJson(reqBuilder(ep).post("{}".toRequestBody(jsonType)).build())
    }

    suspend fun setPinned(fileId: String, pinned: Boolean) = withContext(Dispatchers.IO) {
        val payload = JSONObject().put("pinned", pinned).toString()
        executeJson(reqBuilder("/myprocloud/api/files/$fileId/pin").post(payload.toRequestBody(jsonType)).build())
    }

    suspend fun deleteItem(fileId: String, permanent: Boolean = false) = withContext(Dispatchers.IO) {
        val url = "/myprocloud/api/files/$fileId" + if (permanent) "?permanent=1" else ""
        executeJson(reqBuilder(url).delete().build())
    }

    suspend fun untrashItem(fileId: String) = withContext(Dispatchers.IO) {
        executeJson(reqBuilder("/myprocloud/api/files/$fileId/untrash").post("{}".toRequestBody(jsonType)).build())
    }

    suspend fun checkDuplicate(name: String, size: Long): CloudItem? = withContext(Dispatchers.IO) {
        val payload = JSONObject().put("name", name).put("size", size).toString()
        val json = executeJson(reqBuilder("/myprocloud/api/files/check-duplicate").post(payload.toRequestBody(jsonType)).build())
        json.optJSONObject("duplicate")?.let { parseItem(it) }
    }

    suspend fun getStorageStats(): StorageStats = withContext(Dispatchers.IO) {
        val json = executeJson(reqBuilder("/myprocloud/api/files/storage-stats").get().build())
        val s = json.optJSONObject("storage") ?: JSONObject()
        StorageStats(
            totalFiles = s.optInt("total_files"),
            localFiles = s.optInt("local_files"),
            cloudOnlyFiles = s.optInt("cloud_only_files"),
            localBytes = s.optLong("local_bytes"),
            savedBytes = s.optLong("saved_bytes"),
            totalBytes = s.optLong("total_bytes"),
            keepLocalCount = json.optInt("keep_local_count", 100)
        )
    }

    suspend fun applyRetention(keepLocalCount: Int): StorageStats = withContext(Dispatchers.IO) {
        val payload = JSONObject().put("keep_local_count", keepLocalCount.coerceAtLeast(0)).toString()
        val json = executeJson(reqBuilder("/myprocloud/api/files/apply-retention").post(payload.toRequestBody(jsonType)).build())
        json.optJSONObject("user")?.let { prefs.userProfile = parseUser(it) }
        val s = json.optJSONObject("storage") ?: JSONObject()
        StorageStats(
            totalFiles = s.optInt("total_files"),
            localFiles = s.optInt("local_files"),
            cloudOnlyFiles = s.optInt("cloud_only_files"),
            localBytes = s.optLong("local_bytes"),
            savedBytes = s.optLong("saved_bytes"),
            totalBytes = s.optLong("total_bytes"),
            keepLocalCount = keepLocalCount
        )
    }
}
