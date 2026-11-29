package sh.paseo.unifiedpush

import android.content.Intent
import android.util.Log
import org.unifiedpush.android.connector.FailedReason
import org.unifiedpush.android.connector.PushService
import org.unifiedpush.android.connector.data.PushEndpoint
import org.unifiedpush.android.connector.data.PushMessage

/**
 * Receives UnifiedPush messages and endpoint lifecycle events from the chosen distributor app
 * (such as ntfy), including while Paseo is backgrounded or stopped.
 */
class PaseoUnifiedPushService : PushService() {
  override fun onMessage(message: PushMessage, instance: String) {
    val payload = parseUnifiedPushPayload(message.content) ?: return
    NotificationPresenter.show(this, payload, System.currentTimeMillis())
  }

  override fun onNewEndpoint(endpoint: PushEndpoint, instance: String) {
    val url = endpoint.url.trim()
    if (url.isEmpty()) return
    UnifiedPushState.saveEndpoint(this, url)
    sendBroadcast(
      Intent(PaseoUnifiedPushModule.ACTION_ENDPOINT)
        .setPackage(packageName)
        .putExtra(PaseoUnifiedPushModule.EXTRA_ENDPOINT, url),
    )
  }

  override fun onUnregistered(instance: String) {
    UnifiedPushState.saveEndpoint(this, null)
    sendBroadcast(
      Intent(PaseoUnifiedPushModule.ACTION_ENDPOINT)
        .setPackage(packageName),
    )
  }

  override fun onRegistrationFailed(reason: FailedReason, instance: String) {
    Log.w("PaseoUnifiedPush", "UnifiedPush registration failed: $reason")
  }
}
