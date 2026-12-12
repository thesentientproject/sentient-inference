package com.sentient.soul.rn

import android.app.Activity
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.os.Environment
import android.provider.DocumentsContract
import com.facebook.react.bridge.*
import com.facebook.react.modules.core.DeviceEventManagerModule
import org.json.JSONObject
import java.io.BufferedReader
import java.io.File
import java.io.InputStreamReader
import java.io.OutputStreamWriter
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicReference
import java.util.regex.Pattern

/**
 * Native Android workspace filesystem, streaming shell, checkpoint/diff,
 * Scoped Storage (SAF) tree picker, and foreground-agent helper for Sentinel AI.
 */
class SoulTerminalModule(private val reactCtx: ReactApplicationContext) :
    ReactContextBaseJavaModule(reactCtx) {

    override fun getName(): String = "SoulTerminal"

    companion object {
        private const val REQ_SAF_TREE = 9410
        private const val PREFS = "soul_rn_prefs"
        private const val KEY_SAF_URI = "sentinel_saf_uri"
    }

    private val runningProcess = AtomicReference<Process?>(null)
    private val activeStdin = AtomicReference<OutputStreamWriter?>(null)
    @Volatile private var pendingSafPromise: Promise? = null

    init {
        reactCtx.addActivityEventListener(object : BaseActivityEventListener() {
            override fun onActivityResult(activity: Activity, requestCode: Int, resultCode: Int, data: Intent?) {
                if (requestCode != REQ_SAF_TREE) return
                val p = pendingSafPromise ?: return
                pendingSafPromise = null
                if (resultCode != Activity.RESULT_OK || data?.data == null) {
                    p.resolve(null)
                    return
                }
                val uri = data.data!!
                runCatching {
                    val flags = Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_GRANT_WRITE_URI_PERMISSION
                    reactCtx.contentResolver.takePersistableUriPermission(uri, flags)
                }
                reactCtx.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
                    .edit()
                    .putString(KEY_SAF_URI, uri.toString())
                    .apply()
                p.resolve(uri.toString())
            }
        })
    }

    @ReactMethod
    fun addListener(eventName: String) {
        // Required by React Native NativeEventEmitter
    }

    @ReactMethod
    fun removeListeners(count: Int) {
        // Required by React Native NativeEventEmitter
    }

    private fun emitEvent(name: String, params: WritableMap) {
        if (!reactCtx.hasActiveReactInstance()) return
        runCatching {
            reactCtx.getJSModule(DeviceEventManagerModule.RCTDeviceEventEmitter::class.java)
                .emit(name, params)
        }
    }

    private fun workspaceRoot(): File {
        val dir = File(reactCtx.filesDir, "sentinel-workspace")
        if (!dir.exists()) dir.mkdirs()
        return dir
    }

    private fun checkpointsRoot(): File {
        val dir = File(reactCtx.filesDir, "sentinel-checkpoints")
        if (!dir.exists()) dir.mkdirs()
        return dir
    }

    private fun sdcardRoot(): File =
        Environment.getExternalStorageDirectory() ?: File("/sdcard")

    private fun getSavedSafUri(): Uri? {
        val raw = reactCtx.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getString(KEY_SAF_URI, null)
        return if (raw.isNullOrEmpty()) null else Uri.parse(raw)
    }

    private fun resolveSafePath(rawPath: String?): File {
        val ws = workspaceRoot().canonicalFile
        val clean = (rawPath ?: "").trim()
        if (clean.isEmpty() || clean == "." || clean == "~") return ws
        val candidate = if (clean.startsWith("/")) {
            File(clean).canonicalFile
        } else {
            File(ws, clean).canonicalFile
        }
        val wsPath = ws.path
        val sdPath = runCatching { sdcardRoot().canonicalPath }.getOrDefault("/sdcard")
        val targetPath = candidate.path
        val inWs = targetPath == wsPath || targetPath.startsWith("$wsPath/")
        val inSd = targetPath == sdPath || targetPath.startsWith("$sdPath/") || targetPath.startsWith("/sdcard/")
        if (!inWs && !inSd) {
            throw SecurityException("Access restricted to Sentinel workspace, saf://, or /sdcard: $targetPath")
        }
        return candidate
    }

    private fun findSafChildUri(treeUri: Uri, relPath: String, createDirs: Boolean = false, mimeType: String = "text/plain"): Uri? {
        val cr = reactCtx.contentResolver
        val rootDocId = DocumentsContract.getTreeDocumentId(treeUri)
        var curDocId = rootDocId
        val segments = relPath.removePrefix("saf://").trim('/').split('/').filter { it.isNotEmpty() && it != "." }
        if (segments.isEmpty()) {
            return DocumentsContract.buildDocumentUriUsingTree(treeUri, curDocId)
        }
        for (i in segments.indices) {
            val seg = segments[i]
            val isLast = i == segments.lastIndex
            val childrenUri = DocumentsContract.buildChildDocumentsUriUsingTree(treeUri, curDocId)
            var foundId: String? = null
            var foundMime: String? = null
            cr.query(
                childrenUri,
                arrayOf(DocumentsContract.Document.COLUMN_DOCUMENT_ID, DocumentsContract.Document.COLUMN_DISPLAY_NAME, DocumentsContract.Document.COLUMN_MIME_TYPE),
                null,
                null,
                null,
            )?.use { cursor ->
                while (cursor.moveToNext()) {
                    if (cursor.getString(1) == seg) {
                        foundId = cursor.getString(0)
                        foundMime = cursor.getString(2)
                        break
                    }
                }
            }
            if (foundId != null) {
                curDocId = foundId!!
                if (isLast) {
                    return DocumentsContract.buildDocumentUriUsingTree(treeUri, curDocId)
                }
            } else if (createDirs) {
                val parentUri = DocumentsContract.buildDocumentUriUsingTree(treeUri, curDocId)
                val newMime = if (isLast) mimeType else DocumentsContract.Document.MIME_TYPE_DIR
                val created = DocumentsContract.createDocument(cr, parentUri, newMime, seg) ?: return null
                curDocId = DocumentsContract.getDocumentId(created)
                if (isLast) return created
            } else {
                return null
            }
        }
        return null
    }

    private fun computeSimpleDiff(pathLabel: String, before: String, after: String): String {
        val oldLines = if (before.isEmpty()) emptyList() else before.split("\n")
        val newLines = if (after.isEmpty()) emptyList() else after.split("\n")
        val sb = StringBuilder("--- a/$pathLabel\n+++ b/$pathLabel\n")
        val max = maxOf(oldLines.size, newLines.size).coerceAtMost(220)
        var changes = 0
        for (i in 0 until max) {
            val o = oldLines.getOrNull(i)
            val n = newLines.getOrNull(i)
            if (o != n) {
                if (o != null) sb.append("- ${i + 1}: $o\n")
                if (n != null) sb.append("+ ${i + 1}: $n\n")
                changes++
            }
            if (sb.length > 3800) {
                sb.append("... (diff truncated)\n")
                break
            }
        }
        if (changes == 0) sb.append("(no line changes)\n")
        return sb.toString().trimEnd()
    }

    private fun createCheckpoint(path: String, existed: Boolean, beforeBytes: ByteArray): String {
        val snapId = "snap_${System.currentTimeMillis()}_${(100..999).random()}"
        val dir = File(checkpointsRoot(), snapId).apply { mkdirs() }
        val meta = JSONObject().apply {
            put("path", path)
            put("existed", existed)
        }
        File(dir, "meta.json").writeText(meta.toString(), Charsets.UTF_8)
        if (existed) {
            File(dir, "orig.bin").writeBytes(beforeBytes)
        }
        return snapId
    }

    @ReactMethod
    fun undoCheckpoint(snapId: String, promise: Promise) {
        Thread {
            try {
                val dir = File(checkpointsRoot(), snapId)
                val metaFile = File(dir, "meta.json")
                if (!metaFile.exists()) {
                    promise.reject("UNDO_MISS", "Checkpoint not found: $snapId")
                    return@Thread
                }
                val meta = JSONObject(metaFile.readText(Charsets.UTF_8))
                val targetPath = meta.getString("path")
                val existed = meta.getBoolean("existed")
                if (targetPath.startsWith("saf://")) {
                    val tree = getSavedSafUri() ?: throw IllegalStateException("No SAF folder mounted")
                    val docUri = findSafChildUri(tree, targetPath, createDirs = existed)
                    if (existed && docUri != null) {
                        val bytes = File(dir, "orig.bin").readBytes()
                        reactCtx.contentResolver.openOutputStream(docUri, "wt")?.use { it.write(bytes) }
                    } else if (!existed && docUri != null) {
                        DocumentsContract.deleteDocument(reactCtx.contentResolver, docUri)
                    }
                } else {
                    val f = resolveSafePath(targetPath)
                    if (existed) {
                        f.parentFile?.let { if (!it.exists()) it.mkdirs() }
                        f.writeBytes(File(dir, "orig.bin").readBytes())
                    } else if (f.exists()) {
                        f.delete()
                    }
                }
                dir.deleteRecursively()
                val out = Arguments.createMap().apply {
                    putBoolean("ok", true)
                    putString("restoredPath", targetPath)
                    putBoolean("existedBefore", existed)
                }
                promise.resolve(out)
            } catch (e: Exception) {
                promise.reject("UNDO_ERR", e.message, e)
            }
        }.start()
    }

    @ReactMethod
    fun getWorkspaceInfo(promise: Promise) {
        try {
            val ws = workspaceRoot()
            val nativeLib = reactCtx.applicationInfo.nativeLibraryDir
            val out = Arguments.createMap().apply {
                putString("workspaceDir", ws.canonicalPath)
                putString("sdcardDir", runCatching { sdcardRoot().canonicalPath }.getOrDefault("/sdcard"))
                putString("shellPath", if (File("/system/bin/sh").exists()) "/system/bin/sh" else "sh")
                putString("nativeLibDir", nativeLib ?: "")
                putString("abi", Build.SUPPORTED_ABIS.firstOrNull() ?: "arm64-v8a")
                putString("safUri", getSavedSafUri()?.toString() ?: "")
            }
            promise.resolve(out)
        } catch (e: Exception) {
            promise.reject("TERM_INFO_ERR", e.message, e)
        }
    }

    @ReactMethod
    fun pickExternalFolder(promise: Promise) {
        val activity = reactCtx.currentActivity
        if (activity == null) {
            promise.reject("NO_ACTIVITY", "Current activity unavailable")
            return
        }
        pendingSafPromise = promise
        val intent = Intent(Intent.ACTION_OPEN_DOCUMENT_TREE).apply {
            addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_GRANT_WRITE_URI_PERMISSION or Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION)
        }
        activity.startActivityForResult(intent, REQ_SAF_TREE)
    }

    @ReactMethod
    fun clearSafFolder(promise: Promise) {
        reactCtx.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().remove(KEY_SAF_URI).apply()
        promise.resolve(true)
    }

    @ReactMethod
    fun setAgentNotification(active: Boolean, title: String?, detail: String?, promise: Promise) {
        try {
            if (!active) {
                if (!SoulBridgeService.isRunning || SoulBridgeService.lastStatus == detail) {
                    // Only stop if not running hybrid BT polling, otherwise update text cleanly
                }
                val prefs = reactCtx.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
                val hasBtBridge = !prefs.getString("gateway_token", "").isNullOrEmpty()
                if (!hasBtBridge) {
                    reactCtx.stopService(Intent(reactCtx, SoulBridgeService::class.java))
                }
                promise.resolve(true)
                return
            }
            val intent = Intent(reactCtx, SoulBridgeService::class.java).apply {
                putExtra(SoulBridgeService.EXTRA_AGENT_TITLE, title ?: "Sentinel AI Build Agent")
                putExtra(SoulBridgeService.EXTRA_AGENT_TEXT, detail ?: "Executing tools in background...")
                putExtra(SoulBridgeService.EXTRA_AGENT_ONLY, true)
            }
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                reactCtx.startForegroundService(intent)
            } else {
                reactCtx.startService(intent)
            }
            promise.resolve(true)
        } catch (e: Exception) {
            promise.resolve(false)
        }
    }

    @ReactMethod
    fun launchTermuxCommand(command: String, workDir: String?, promise: Promise) {
        try {
            val intent = Intent().apply {
                setClassName("com.termux", "com.termux.app.RunCommandService")
                action = "com.termux.RUN_COMMAND"
                putExtra("com.termux.RUN_COMMAND_PATH", "/data/data/com.termux/files/usr/bin/bash")
                putExtra("com.termux.RUN_COMMAND_ARGUMENTS", arrayOf("-lc", command))
                putExtra("com.termux.RUN_COMMAND_WORKDIR", workDir ?: "/data/data/com.termux/files/home")
                putExtra("com.termux.RUN_COMMAND_BACKGROUND", false)
            }
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                reactCtx.startForegroundService(intent)
            } else {
                reactCtx.startService(intent)
            }
            promise.resolve(true)
        } catch (e: Exception) {
            promise.reject("TERMUX_ERR", "Termux not installed or allow-external-apps disabled: ${e.message}", e)
        }
    }

    @ReactMethod
    fun sendShellInput(text: String, promise: Promise) {
        try {
            val writer = activeStdin.get()
            if (writer == null) {
                promise.resolve(false)
                return
            }
            writer.write(text)
            writer.flush()
            promise.resolve(true)
        } catch (e: Exception) {
            promise.resolve(false)
        }
    }

    @ReactMethod
    fun killRunningCommand(promise: Promise) {
        val p = runningProcess.getAndSet(null)
        activeStdin.set(null)
        if (p != null) {
            runCatching { p.destroy() }
            runCatching { p.destroyForcibly() }
        }
        promise.resolve(p != null)
    }

    @ReactMethod
    fun runCommand(command: String, cwd: String?, timeoutMs: Int, promise: Promise) {
        runCommandStream(command, cwd, "", timeoutMs, promise)
    }

    @ReactMethod
    fun runCommandStream(command: String, cwd: String?, reqId: String, timeoutMs: Int, promise: Promise) {
        Thread {
            val t0 = System.currentTimeMillis()
            var proc: Process? = null
            try {
                val workDir = resolveSafePath(cwd)
                if (!workDir.exists()) workDir.mkdirs()

                val pb = ProcessBuilder("/system/bin/sh", "-c", command)
                pb.directory(workDir)
                val env = pb.environment()
                env["HOME"] = workspaceRoot().canonicalPath
                env["PWD"] = workDir.canonicalPath
                env["TERM"] = "xterm-256color"

                proc = pb.start()
                runningProcess.set(proc)
                activeStdin.set(OutputStreamWriter(proc.outputStream, Charsets.UTF_8))

                val outBuf = StringBuilder()
                val errBuf = StringBuilder()

                val outThread = Thread {
                    BufferedReader(InputStreamReader(proc.inputStream)).use { br ->
                        var line = br.readLine()
                        while (line != null && outBuf.length < 28000) {
                            outBuf.append(line).append('\n')
                            if (reqId.isNotEmpty()) {
                                val ev = Arguments.createMap().apply {
                                    putString("reqId", reqId)
                                    putString("stream", "stdout")
                                    putString("line", line)
                                }
                                emitEvent("SentinelTermOut", ev)
                            }
                            line = br.readLine()
                        }
                    }
                }
                val errThread = Thread {
                    BufferedReader(InputStreamReader(proc.errorStream)).use { br ->
                        var line = br.readLine()
                        while (line != null && errBuf.length < 16000) {
                            errBuf.append(line).append('\n')
                            if (reqId.isNotEmpty()) {
                                val ev = Arguments.createMap().apply {
                                    putString("reqId", reqId)
                                    putString("stream", "stderr")
                                    putString("line", line)
                                }
                                emitEvent("SentinelTermOut", ev)
                            }
                            line = br.readLine()
                        }
                    }
                }
                outThread.start()
                errThread.start()

                val safeTimeout = timeoutMs.coerceIn(1500, 120000).toLong()
                val finished = proc.waitFor(safeTimeout, TimeUnit.MILLISECONDS)
                var timedOut = false
                if (!finished) {
                    timedOut = true
                    runCatching { proc.destroyForcibly() }
                }
                outThread.join(600)
                errThread.join(600)
                runningProcess.compareAndSet(proc, null)
                activeStdin.set(null)

                val exitCode = if (timedOut) -1 else proc.exitValue()
                val res = Arguments.createMap().apply {
                    putString("stdout", outBuf.toString().trimEnd())
                    putString("stderr", errBuf.toString().trimEnd())
                    putInt("exitCode", exitCode)
                    putBoolean("timedOut", timedOut)
                    putString("cwd", workDir.canonicalPath)
                    putDouble("durationMs", (System.currentTimeMillis() - t0).toDouble())
                }
                promise.resolve(res)
            } catch (e: Exception) {
                runningProcess.compareAndSet(proc, null)
                activeStdin.set(null)
                promise.reject("TERM_EXEC_ERR", e.message, e)
            }
        }.start()
    }

    @ReactMethod
    fun listFiles(dirPath: String?, maxDepth: Int, promise: Promise) {
        Thread {
            try {
                val clean = (dirPath ?: "").trim()
                if (clean.startsWith("saf://")) {
                    val tree = getSavedSafUri()
                    if (tree == null) {
                        promise.resolve(Arguments.createArray())
                        return@Thread
                    }
                    val targetUri = findSafChildUri(tree, clean) ?: run {
                        promise.resolve(Arguments.createArray())
                        return@Thread
                    }
                    val docId = DocumentsContract.getDocumentId(targetUri)
                    val childrenUri = DocumentsContract.buildChildDocumentsUriUsingTree(tree, docId)
                    val arr = Arguments.createArray()
                    val baseRel = clean.removePrefix("saf://").trim('/')
                    reactCtx.contentResolver.query(
                        childrenUri,
                        arrayOf(
                            DocumentsContract.Document.COLUMN_DISPLAY_NAME,
                            DocumentsContract.Document.COLUMN_MIME_TYPE,
                            DocumentsContract.Document.COLUMN_SIZE,
                        ),
                        null,
                        null,
                        null,
                    )?.use { c ->
                        while (c.moveToNext() && arr.size() < 250) {
                            val name = c.getString(0) ?: continue
                            val isDir = c.getString(1) == DocumentsContract.Document.MIME_TYPE_DIR
                            val size = c.getLong(2).toDouble()
                            val rel = if (baseRel.isEmpty()) "saf://$name" else "saf://$baseRel/$name"
                            arr.pushMap(Arguments.createMap().apply {
                                putString("name", name)
                                putString("path", rel)
                                putBoolean("isDirectory", isDir)
                                putDouble("size", size)
                            })
                        }
                    }
                    promise.resolve(arr)
                    return@Thread
                }

                val root = resolveSafePath(dirPath)
                if (!root.exists()) {
                    promise.resolve(Arguments.createArray())
                    return@Thread
                }
                val arr = Arguments.createArray()
                val limit = maxDepth.coerceIn(1, 6)
                var count = 0

                fun walk(cur: File, depth: Int, prefix: String) {
                    if (depth > limit || count >= 250) return
                    val children = cur.listFiles()?.sortedWith(compareBy({ !it.isDirectory }, { it.name })) ?: return
                    for (f in children) {
                        if (count >= 250) break
                        if (f.name == ".git" || f.name == "node_modules") continue
                        val rel = if (prefix.isEmpty()) f.name else "$prefix/${f.name}"
                        arr.pushMap(Arguments.createMap().apply {
                            putString("name", rel)
                            putString("path", f.canonicalPath)
                            putBoolean("isDirectory", f.isDirectory)
                            putDouble("size", if (f.isFile) f.length().toDouble() else 0.0)
                        })
                        count++
                        if (f.isDirectory && depth < limit) {
                            walk(f, depth + 1, rel)
                        }
                    }
                }
                walk(root, 1, "")
                promise.resolve(arr)
            } catch (e: Exception) {
                promise.reject("FS_LIST_ERR", e.message, e)
            }
        }.start()
    }

    @ReactMethod
    fun readFile(filePath: String, startLine: Int, endLine: Int, promise: Promise) {
        Thread {
            try {
                val rawText: String
                val canonPath: String
                if (filePath.startsWith("saf://")) {
                    val tree = getSavedSafUri() ?: throw IllegalStateException("No external SAF folder selected")
                    val docUri = findSafChildUri(tree, filePath) ?: throw IllegalStateException("File not found in SAF folder: $filePath")
                    rawText = reactCtx.contentResolver.openInputStream(docUri)?.bufferedReader(Charsets.UTF_8)?.use { it.readText() }
                        ?: ""
                    canonPath = filePath
                } else {
                    val f = resolveSafePath(filePath)
                    if (!f.exists() || !f.isFile) {
                        promise.reject("FS_NOT_FOUND", "File not found: ${f.path}")
                        return@Thread
                    }
                    rawText = f.readText(Charsets.UTF_8)
                    canonPath = f.canonicalPath
                }

                val lines = if (rawText.isEmpty()) emptyList() else rawText.split("\n")
                val from = (if (startLine <= 0) 1 else startLine).coerceAtMost((lines.size).coerceAtLeast(1))
                val to = (if (endLine <= 0) (from + 299) else endLine).coerceAtMost(lines.size)
                val sb = StringBuilder()
                for (i in from..to) {
                    if (i - 1 < lines.size) sb.append(i).append(": ").append(lines[i - 1]).append('\n')
                    if (sb.length > 36000) break
                }
                promise.resolve(Arguments.createMap().apply {
                    putString("path", canonPath)
                    putInt("totalLines", lines.size)
                    putInt("startLine", from)
                    putInt("endLine", to)
                    putString("content", sb.toString().trimEnd())
                })
            } catch (e: Exception) {
                promise.reject("FS_READ_ERR", e.message, e)
            }
        }.start()
    }

    @ReactMethod
    fun writeFile(filePath: String, content: String, append: Boolean, promise: Promise) {
        Thread {
            try {
                val existed: Boolean
                val beforeTxt: String
                val canonPath: String

                if (filePath.startsWith("saf://")) {
                    val tree = getSavedSafUri() ?: throw IllegalStateException("No external SAF folder selected")
                    val existingUri = findSafChildUri(tree, filePath)
                    existed = existingUri != null
                    beforeTxt = if (existingUri != null) {
                        reactCtx.contentResolver.openInputStream(existingUri)?.bufferedReader(Charsets.UTF_8)?.use { it.readText() } ?: ""
                    } else ""
                    val docUri = existingUri ?: findSafChildUri(tree, filePath, createDirs = true)
                        ?: throw IllegalStateException("Could not create SAF file: $filePath")
                    val nextTxt = if (append) beforeTxt + content else content
                    reactCtx.contentResolver.openOutputStream(docUri, "wt")?.use {
                        it.write(nextTxt.toByteArray(Charsets.UTF_8))
                    }
                    canonPath = filePath
                } else {
                    val f = resolveSafePath(filePath)
                    existed = f.exists() && f.isFile
                    beforeTxt = if (existed) f.readText(Charsets.UTF_8) else ""
                    f.parentFile?.let { if (!it.exists()) it.mkdirs() }
                    if (append) f.appendText(content, Charsets.UTF_8) else f.writeText(content, Charsets.UTF_8)
                    canonPath = f.canonicalPath
                }

                val afterTxt = if (append) beforeTxt + content else content
                val snapId = createCheckpoint(canonPath, existed, beforeTxt.toByteArray(Charsets.UTF_8))
                val diff = computeSimpleDiff(canonPath.substringAfterLast('/'), beforeTxt, afterTxt)

                promise.resolve(Arguments.createMap().apply {
                    putBoolean("ok", true)
                    putString("path", canonPath)
                    putInt("bytes", content.toByteArray(Charsets.UTF_8).size)
                    putString("snapshotId", snapId)
                    putString("diff", diff)
                })
            } catch (e: Exception) {
                promise.reject("FS_WRITE_ERR", e.message, e)
            }
        }.start()
    }

    @ReactMethod
    fun editFile(filePath: String, target: String, replacement: String, promise: Promise) {
        Thread {
            try {
                val txt: String
                val canonPath: String
                var safDocUri: Uri? = null

                if (filePath.startsWith("saf://")) {
                    val tree = getSavedSafUri() ?: throw IllegalStateException("No external SAF folder selected")
                    safDocUri = findSafChildUri(tree, filePath) ?: throw IllegalStateException("File not found: $filePath")
                    txt = reactCtx.contentResolver.openInputStream(safDocUri)?.bufferedReader(Charsets.UTF_8)?.use { it.readText() } ?: ""
                    canonPath = filePath
                } else {
                    val f = resolveSafePath(filePath)
                    if (!f.exists() || !f.isFile) {
                        promise.reject("FS_NOT_FOUND", "File not found: ${f.path}")
                        return@Thread
                    }
                    txt = f.readText(Charsets.UTF_8)
                    canonPath = f.canonicalPath
                }

                if (!txt.contains(target)) {
                    promise.reject("FS_EDIT_MISS", "Target text not found in $filePath")
                    return@Thread
                }
                val updated = txt.replace(target, replacement)
                val snapId = createCheckpoint(canonPath, true, txt.toByteArray(Charsets.UTF_8))

                if (safDocUri != null) {
                    reactCtx.contentResolver.openOutputStream(safDocUri, "wt")?.use {
                        it.write(updated.toByteArray(Charsets.UTF_8))
                    }
                } else {
                    resolveSafePath(filePath).writeText(updated, Charsets.UTF_8)
                }

                val diff = computeSimpleDiff(canonPath.substringAfterLast('/'), txt, updated)
                promise.resolve(Arguments.createMap().apply {
                    putBoolean("ok", true)
                    putString("path", canonPath)
                    putString("snapshotId", snapId)
                    putString("diff", diff)
                })
            } catch (e: Exception) {
                promise.reject("FS_EDIT_ERR", e.message, e)
            }
        }.start()
    }

    @ReactMethod
    fun deleteFile(filePath: String, promise: Promise) {
        Thread {
            try {
                if (filePath.startsWith("saf://")) {
                    val tree = getSavedSafUri() ?: throw IllegalStateException("No SAF folder mounted")
                    val docUri = findSafChildUri(tree, filePath) ?: run {
                        promise.resolve(false)
                        return@Thread
                    }
                    promise.resolve(DocumentsContract.deleteDocument(reactCtx.contentResolver, docUri))
                    return@Thread
                }
                val f = resolveSafePath(filePath)
                if (!f.exists()) {
                    promise.resolve(false)
                    return@Thread
                }
                if (f.isFile) {
                    createCheckpoint(f.canonicalPath, true, f.readBytes())
                }
                val ok = if (f.isDirectory) f.deleteRecursively() else f.delete()
                promise.resolve(ok)
            } catch (e: Exception) {
                promise.reject("FS_DEL_ERR", e.message, e)
            }
        }.start()
    }

    @ReactMethod
    fun searchCode(query: String, dirPath: String?, promise: Promise) {
        Thread {
            try {
                val root = resolveSafePath(dirPath)
                if (!root.exists() || query.isEmpty()) {
                    promise.resolve(Arguments.createArray())
                    return@Thread
                }
                val pattern = runCatching { Pattern.compile(query, Pattern.CASE_INSENSITIVE) }.getOrNull()
                val arr = Arguments.createArray()

                fun scan(cur: File, depth: Int, prefix: String) {
                    if (depth > 6 || arr.size() >= 80) return
                    val files = cur.listFiles() ?: return
                    for (f in files) {
                        if (arr.size() >= 80) break
                        if (f.name == ".git" || f.name == "node_modules") continue
                        val rel = if (prefix.isEmpty()) f.name else "$prefix/${f.name}"
                        if (f.isDirectory) {
                            scan(f, depth + 1, rel)
                        } else if (f.isFile && f.length() < 512 * 1024) {
                            runCatching {
                                f.readLines(Charsets.UTF_8).forEachIndexed { idx, line ->
                                    if (arr.size() >= 80) return@forEachIndexed
                                    val hit = if (pattern != null) pattern.matcher(line).find()
                                    else line.contains(query, ignoreCase = true)
                                    if (hit) {
                                        arr.pushMap(Arguments.createMap().apply {
                                            putString("path", rel)
                                            putInt("line", idx + 1)
                                            putString("text", line.trim().take(200))
                                        })
                                    }
                                }
                            }
                        }
                    }
                }
                scan(root, 1, "")
                promise.resolve(arr)
            } catch (e: Exception) {
                promise.reject("FS_SEARCH_ERR", e.message, e)
            }
        }.start()
    }
}
