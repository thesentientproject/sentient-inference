package com.sentient.soul.rn

import android.os.Environment
import com.facebook.react.bridge.*
import java.io.BufferedReader
import java.io.File
import java.io.InputStreamReader
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicReference
import java.util.regex.Pattern

/** Native Android workspace filesystem & shell process bridge for Sentinel AI Terminal + Build tools. */
class SoulTerminalModule(private val reactCtx: ReactApplicationContext) :
    ReactContextBaseJavaModule(reactCtx) {

    override fun getName(): String = "SoulTerminal"

    private val runningProcess = AtomicReference<Process?>(null)

    private fun workspaceRoot(): File {
        val dir = File(reactCtx.filesDir, "sentinel-workspace")
        if (!dir.exists()) dir.mkdirs()
        return dir
    }

    private fun sdcardRoot(): File =
        Environment.getExternalStorageDirectory() ?: File("/sdcard")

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
            throw SecurityException("Access restricted to Sentinel workspace or /sdcard: $targetPath")
        }
        return candidate
    }

    @ReactMethod
    fun getWorkspaceInfo(promise: Promise) {
        try {
            val ws = workspaceRoot()
            val out = Arguments.createMap().apply {
                putString("workspaceDir", ws.canonicalPath)
                putString("sdcardDir", runCatching { sdcardRoot().canonicalPath }.getOrDefault("/sdcard"))
                putString("shellPath", if (File("/system/bin/sh").exists()) "/system/bin/sh" else "sh")
            }
            promise.resolve(out)
        } catch (e: Exception) {
            promise.reject("TERM_INFO_ERR", e.message, e)
        }
    }

    @ReactMethod
    fun killRunningCommand(promise: Promise) {
        val p = runningProcess.getAndSet(null)
        if (p != null) {
            runCatching { p.destroy() }
            runCatching { p.destroyForcibly() }
        }
        promise.resolve(p != null)
    }

    @ReactMethod
    fun runCommand(command: String, cwd: String?, timeoutMs: Int, promise: Promise) {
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

                val outBuf = StringBuilder()
                val errBuf = StringBuilder()

                val outThread = Thread {
                    BufferedReader(InputStreamReader(proc.inputStream)).use { br ->
                        var line = br.readLine()
                        while (line != null && outBuf.length < 28000) {
                            outBuf.append(line).append('\n')
                            line = br.readLine()
                        }
                    }
                }
                val errThread = Thread {
                    BufferedReader(InputStreamReader(proc.errorStream)).use { br ->
                        var line = br.readLine()
                        while (line != null && errBuf.length < 16000) {
                            errBuf.append(line).append('\n')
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
                promise.reject("TERM_EXEC_ERR", e.message, e)
            }
        }.start()
    }

    @ReactMethod
    fun listFiles(dirPath: String?, maxDepth: Int, promise: Promise) {
        Thread {
            try {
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
                        val item = Arguments.createMap().apply {
                            putString("name", rel)
                            putString("path", f.canonicalPath)
                            putBoolean("isDirectory", f.isDirectory)
                            putDouble("size", if (f.isFile) f.length().toDouble() else 0.0)
                        }
                        arr.pushMap(item)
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
                val f = resolveSafePath(filePath)
                if (!f.exists() || !f.isFile) {
                    promise.reject("FS_NOT_FOUND", "File not found: ${f.path}")
                    return@Thread
                }
                val lines = f.readLines(Charsets.UTF_8)
                val from = (if (startLine <= 0) 1 else startLine).coerceAtMost((lines.size).coerceAtLeast(1))
                val to = (if (endLine <= 0) (from + 299) else endLine).coerceAtMost(lines.size)
                val sb = StringBuilder()
                for (i in from..to) {
                    if (i - 1 < lines.size) {
                        sb.append(i).append(": ").append(lines[i - 1]).append('\n')
                    }
                    if (sb.length > 36000) break
                }
                val out = Arguments.createMap().apply {
                    putString("path", f.canonicalPath)
                    putInt("totalLines", lines.size)
                    putInt("startLine", from)
                    putInt("endLine", to)
                    putString("content", sb.toString().trimEnd())
                }
                promise.resolve(out)
            } catch (e: Exception) {
                promise.reject("FS_READ_ERR", e.message, e)
            }
        }.start()
    }

    @ReactMethod
    fun writeFile(filePath: String, content: String, append: Boolean, promise: Promise) {
        Thread {
            try {
                val f = resolveSafePath(filePath)
                f.parentFile?.let { if (!it.exists()) it.mkdirs() }
                if (append) {
                    f.appendText(content, Charsets.UTF_8)
                } else {
                    f.writeText(content, Charsets.UTF_8)
                }
                val out = Arguments.createMap().apply {
                    putBoolean("ok", true)
                    putString("path", f.canonicalPath)
                    putInt("bytes", content.toByteArray(Charsets.UTF_8).size)
                }
                promise.resolve(out)
            } catch (e: Exception) {
                promise.reject("FS_WRITE_ERR", e.message, e)
            }
        }.start()
    }

    @ReactMethod
    fun editFile(filePath: String, target: String, replacement: String, promise: Promise) {
        Thread {
            try {
                val f = resolveSafePath(filePath)
                if (!f.exists() || !f.isFile) {
                    promise.reject("FS_NOT_FOUND", "File not found: ${f.path}")
                    return@Thread
                }
                val txt = f.readText(Charsets.UTF_8)
                if (!txt.contains(target)) {
                    promise.reject("FS_EDIT_MISS", "Target text not found in ${f.name}")
                    return@Thread
                }
                val updated = txt.replace(target, replacement)
                f.writeText(updated, Charsets.UTF_8)
                val out = Arguments.createMap().apply {
                    putBoolean("ok", true)
                    putString("path", f.canonicalPath)
                }
                promise.resolve(out)
            } catch (e: Exception) {
                promise.reject("FS_EDIT_ERR", e.message, e)
            }
        }.start()
    }

    @ReactMethod
    fun deleteFile(filePath: String, promise: Promise) {
        Thread {
            try {
                val f = resolveSafePath(filePath)
                if (!f.exists()) {
                    promise.resolve(false)
                    return@Thread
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
                                        val m = Arguments.createMap().apply {
                                            putString("path", rel)
                                            putInt("line", idx + 1)
                                            putString("text", line.trim().take(200))
                                        }
                                        arr.pushMap(m)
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
