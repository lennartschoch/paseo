package sh.paseo.unifiedpush

import org.json.JSONException
import org.json.JSONObject
import java.nio.charset.StandardCharsets

data class UnifiedPushPayload(
  val title: String,
  val body: String,
  val data: JSONObject?,
)

/**
 * Decodes a UTF-8 JSON push payload posted by a Paseo daemon to a UnifiedPush endpoint:
 * `{ "title": "...", "body": "...", "data": { ... } }`.
 *
 * Returns null when the bytes are not a valid JSON object or when both title and body are blank.
 */
fun parseUnifiedPushPayload(raw: ByteArray): UnifiedPushPayload? {
  if (raw.isEmpty()) return null
  val json = try {
    JSONObject(String(raw, StandardCharsets.UTF_8))
  } catch (_: JSONException) {
    return null
  }
  val title = json.optString("title", "").trim()
  val body = json.optString("body", "").trim()
  if (title.isEmpty() && body.isEmpty()) return null
  val data = json.optJSONObject("data")
  return UnifiedPushPayload(
    title = title.ifEmpty { "Paseo" },
    body = body,
    data = data,
  )
}
