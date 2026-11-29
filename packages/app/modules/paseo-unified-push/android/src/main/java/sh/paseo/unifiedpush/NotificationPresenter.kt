package sh.paseo.unifiedpush

import android.app.NotificationChannel
import android.app.NotificationManager
import android.content.Context
import android.os.Build
import expo.modules.notifications.notifications.enums.NotificationPriority
import expo.modules.notifications.notifications.model.Notification
import expo.modules.notifications.notifications.model.NotificationContent
import expo.modules.notifications.notifications.model.NotificationRequest
import expo.modules.notifications.notifications.triggers.ChannelAwareTrigger
import expo.modules.notifications.service.NotificationsService
import java.util.Date
import java.util.UUID

/**
 * Hands a UnifiedPush payload to `expo-notifications`, which displays it when the app is
 * backgrounded or passes it through the JS notification handler when foregrounded.
 */
object NotificationPresenter {
  const val DEFAULT_CHANNEL_ID = "default"

  fun show(context: Context, payload: UnifiedPushPayload, sentTime: Long) {
    ensureDefaultChannel(context)

    val builder = NotificationContent.Builder()
      .setTitle(payload.title)
      .setText(payload.body)
      .setPriority(NotificationPriority.HIGH)
      .setAutoDismiss(true)
      .useDefaultSound()
      .useDefaultVibrationPattern()

    if (payload.data != null) {
      builder.setBody(payload.data)
    }

    val request = NotificationRequest(
      UUID.randomUUID().toString(),
      builder.build(),
      ChannelAwareTrigger(DEFAULT_CHANNEL_ID),
    )
    val timestamp = if (sentTime > 0) Date(sentTime) else Date()
    NotificationsService.receive(context, Notification(request, timestamp))
  }

  private fun ensureDefaultChannel(context: Context) {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
    val manager = context.getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager ?: return
    if (manager.getNotificationChannel(DEFAULT_CHANNEL_ID) != null) return
    val channel = NotificationChannel(
      DEFAULT_CHANNEL_ID,
      "Paseo",
      NotificationManager.IMPORTANCE_HIGH,
    )
    manager.createNotificationChannel(channel)
  }
}
