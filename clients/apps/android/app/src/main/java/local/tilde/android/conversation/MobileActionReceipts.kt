package local.tilde.android.conversation

import local.tilde.android.phone.MobileActionResult
import org.json.JSONArray
import org.json.JSONException
import org.json.JSONObject
import java.io.File
import java.io.IOException
import java.nio.file.Files
import java.nio.file.StandardCopyOption
import java.util.concurrent.TimeUnit

/** A bounded device-local outbox for acknowledgements. It keeps no task contents or credentials. */
internal class MobileActionReceipts(private val file: File) {
    private data class Entry(val result: MobileActionResult, val expiresAt: Long)

    private val entries by lazy { read() }

    fun find(key: String, now: Long): MobileActionResult? {
        if (prune(now)) write()
        return entries[key]?.result
    }

    fun save(key: String, result: MobileActionResult, now: Long) {
        prune(now)
        entries.remove(key)
        entries[key] = Entry(result, now + RECEIPT_TTL)
        if (entries.size > MAX_RECEIPTS) entries.remove(entries.keys.first())
        write()
    }

    fun remove(key: String, now: Long) {
        val expired = prune(now)
        if (entries.remove(key) != null || expired) write()
    }

    private fun prune(now: Long) = entries.values.removeAll { it.expiresAt <= now }

    private fun read(): LinkedHashMap<String, Entry> = try {
        val raw = if (file.length() in 1..MAX_BYTES) JSONArray(file.readText()) else JSONArray()
        val values = LinkedHashMap<String, Entry>()
        for (index in 0 until minOf(raw.length(), MAX_RECEIPTS)) {
            val entry = raw.getJSONObject(index)
            val key = entry.getString("key")
            val id = entry.opt("itemId") as? String
            values[key] = Entry(MobileActionResult(entry.getString("outcome"), id), entry.getLong("expiresAt"))
        }
        values
    } catch (_: JSONException) {
        linkedMapOf()
    } catch (_: IOException) {
        linkedMapOf()
    }

    private fun write() {
        val next = File(file.parentFile, "${file.name}.tmp")
        try {
            if (entries.isEmpty()) {
                Files.deleteIfExists(file.toPath())
                return
            }
            val raw = JSONArray(entries.map { (key, entry) ->
                JSONObject().put("key", key).put("expiresAt", entry.expiresAt)
                    .put("outcome", entry.result.outcome).put("itemId", entry.result.itemId)
            })
            next.writeText(raw.toString())
            Files.move(next.toPath(), file.toPath(), StandardCopyOption.ATOMIC_MOVE, StandardCopyOption.REPLACE_EXISTING)
        } catch (_: IOException) {
            // Keep the result in memory if the device could not persist it.
            next.delete()
        }
    }

    private companion object {
        val RECEIPT_TTL = TimeUnit.DAYS.toMillis(1)
        const val MAX_BYTES = 128_000L
        const val MAX_RECEIPTS = 16
    }
}
