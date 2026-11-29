package sh.paseo.unifiedpush

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.util.Log
import androidx.core.content.ContextCompat
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import org.unifiedpush.android.connector.INSTANCE_DEFAULT
import org.unifiedpush.android.connector.UnifiedPush

/** Persists the last UnifiedPush endpoint so restarts can re-register before the distributor replies. */
object UnifiedPushState {
  private const val PREFERENCES = "paseo.unified-push"
  private const val KEY_ENDPOINT = "endpoint"

  fun readEndpoint(context: Context): String? =
    context.getSharedPreferences(PREFERENCES, Context.MODE_PRIVATE).getString(KEY_ENDPOINT, null)

  fun saveEndpoint(context: Context, endpoint: String?) {
    context.getSharedPreferences(PREFERENCES, Context.MODE_PRIVATE).edit()
      .putString(KEY_ENDPOINT, endpoint)
      .apply()
  }
}

/**
 * Expo native module bridging UnifiedPush distributor discovery, registration, and endpoint
 * updates to the React Native app.
 */
class PaseoUnifiedPushModule : Module() {
  private var receiver: BroadcastReceiver? = null

  override fun definition() = ModuleDefinition {
    Name("PaseoUnifiedPush")

    Events("onEndpoint")

    Function("register") { messageForDistributor: String? ->
      val context = appContext.reactContext ?: return@Function Unit
      if (UnifiedPush.getSavedDistributor(context) == null) {
        val available = UnifiedPush.getDistributors(context).filter { it != context.packageName }
        if (available.size == 1) {
          UnifiedPush.saveDistributor(context, available[0])
        } else {
          return@Function Unit
        }
      }
      UnifiedPush.register(context, INSTANCE_DEFAULT, messageForDistributor, null)
      Unit
    }

    Function("unregister") {
      val context = appContext.reactContext ?: return@Function Unit
      UnifiedPush.unregister(context, INSTANCE_DEFAULT)
      UnifiedPushState.saveEndpoint(context, null)
      Unit
    }

    Function("getEndpoint") {
      val context = appContext.reactContext ?: return@Function null
      UnifiedPushState.readEndpoint(context)
    }

    Function("getDistributor") {
      val context = appContext.reactContext ?: return@Function null
      UnifiedPush.getAckDistributor(context) ?: UnifiedPush.getSavedDistributor(context)
    }

    Function("pickDistributor") {
      val activity = appContext.currentActivity ?: return@Function Unit
      UnifiedPush.tryPickDistributor(activity) { }
      Unit
    }

    /**
     * Lists every installed UnifiedPush distributor (both v2 receivers like ntfy and v3 services).
     */
    Function("distributors") {
      val context = appContext.reactContext ?: return@Function emptyList<String>()
      val found = UnifiedPush.getDistributors(context).filter { it != context.packageName }
      Log.i("PaseoUnifiedPush", "distributors() -> $found")
      found
    }

    /**
     * Saves and registers with a specific distributor package (needed for v2 distributors like ntfy).
     */
    Function("registerWith") { distributor: String, messageForDistributor: String? ->
      val context = appContext.reactContext ?: return@Function Unit
      Log.i("PaseoUnifiedPush", "registerWith($distributor)")
      UnifiedPush.saveDistributor(context, distributor)
      UnifiedPush.register(context, INSTANCE_DEFAULT, messageForDistributor, null)
      Unit
    }

    /** Launches the distributor app so the user can configure their server (e.g. ntfy) and topic. */
    Function("openDistributor") { distributor: String ->
      val context = appContext.reactContext ?: return@Function Unit
      val launch = context.packageManager.getLaunchIntentForPackage(distributor) ?: return@Function Unit
      launch.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
      context.startActivity(launch)
      Unit
    }

    OnStartObserving {
      val context = appContext.reactContext ?: return@OnStartObserving
      receiver = object : BroadcastReceiver() {
        override fun onReceive(context: Context, intent: Intent) {
          sendEvent("onEndpoint", mapOf("endpoint" to intent.getStringExtra(EXTRA_ENDPOINT)))
        }
      }.also {
        ContextCompat.registerReceiver(
          context,
          it,
          IntentFilter(ACTION_ENDPOINT),
          ContextCompat.RECEIVER_NOT_EXPORTED,
        )
      }
    }

    OnStopObserving {
      receiver?.let { appContext.reactContext?.unregisterReceiver(it) }
      receiver = null
    }
  }

  companion object {
    const val ACTION_ENDPOINT = "sh.paseo.UNIFIED_PUSH_ENDPOINT"
    const val EXTRA_ENDPOINT = "endpoint"
  }
}
