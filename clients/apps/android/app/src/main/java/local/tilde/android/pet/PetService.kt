package local.tilde.android.pet

import android.Manifest
import android.app.AppOpsManager
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.content.pm.ServiceInfo
import android.content.res.Configuration
import android.os.IBinder
import android.provider.Settings
import android.widget.Toast
import androidx.annotation.StringRes
import androidx.core.content.ContextCompat
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.launch
import local.tilde.android.R
import local.tilde.android.auth.AuthGraph
import local.tilde.android.auth.ConversationScope
import local.tilde.android.conversation.ChatView
import local.tilde.android.conversation.ConversationGraph
import local.tilde.android.core.SessionLease
import local.tilde.android.platform.logging.AppLog
import local.tilde.android.quickchat.quickChatIntent
import local.tilde.android.voice.CallController

/** Owns the overlay and its optional microphone while the user keeps the pet enabled. */
class PetService : Service() {
    private val work = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)
    private val auth by lazy { AuthGraph.get(this) }
    private val calls by lazy { CallController.get(this) }
    private val notifications by lazy { getSystemService(NotificationManager::class.java) }
    private val appOps by lazy { getSystemService(AppOpsManager::class.java) }
    @Volatile private var scope: ConversationScope? = null
    private var overlay: PetOverlay? = null
    private var voice: PetVoice? = null
    private var chat: ChatView? = null
    private var chatUpdates: Job? = null
    private var chatPose = PetPose.IDLE
    private var voicePose = PetPose.IDLE
    private var watchingPermission = false
    private var foreground = false
    private val permissionChanged = AppOpsManager.OnOpChangedListener { _, _ ->
        work.launch { if (!Settings.canDrawOverlays(this@PetService)) turnOff() }
    }

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (intent?.action != SHOW) {
            turnOff()
            return START_NOT_STICKY
        }
        val selected = auth.conversationScope.value
        val wake = intent.getBooleanExtra(WAKE, false)
        if (selected == null || selected.generation != intent.getLongExtra(GENERATION, -1) ||
            !Settings.canDrawOverlays(this) || (scope != null && scope !== selected)) {
            turnOff()
            return START_NOT_STICKY
        }
        try {
            val lease = auth.productSessionLease(selected)
            val useVoice = wake && lease != null && hasMicrophone(this) && !calls.state.value.busy
            if (wake && !useVoice) notice(R.string.pet_microphone_unavailable)
            updateNotification(useVoice)
            val opening = overlay == null
            if (opening) {
                scope = selected
                overlay = PetOverlay(this, ::openChat).also { it.show() }
                watchChat(selected)
            }
            if (useVoice && voice == null) startVoice(selected, lease)
            if (!useVoice) stopVoice()
            mutableState.value = PetState(visible = true, wakeEnabled = useVoice)
            if (opening) watch(selected)
        } catch (error: RuntimeException) {
            startFailed(error)
        } catch (error: java.io.IOException) {
            startFailed(error)
        }
        return START_NOT_STICKY
    }

    private fun watch(selected: ConversationScope) {
        appOps.startWatchingMode(AppOpsManager.OPSTR_SYSTEM_ALERT_WINDOW, packageName, permissionChanged)
        watchingPermission = true
        work.launch {
            auth.conversationScope.first { it !== selected }
            turnOff()
        }
        work.launch {
            calls.state.collect { call ->
                if (call.busy && voice != null) {
                    notice(R.string.pet_microphone_busy)
                    disableWake()
                }
            }
        }
    }

    private fun watchChat(selected: ConversationScope) {
        // The one visible pet holds a view of the same conversation as the main window.
        val visible = ConversationGraph.create(this, auth, surface = "android-pet").also {
            it.start()
            it.setForeground(true)
        }
        chat = visible
        chatUpdates = work.launch {
            visible.state.map { state ->
                if (state.reply.pending || state.reply.streaming) PetPose.THINKING else PetPose.IDLE
            }.distinctUntilChanged().collect { pose ->
                if (scope !== selected || auth.conversationScope.value !== selected) return@collect
                chatPose = pose
                updatePose()
            }
        }
    }

    private fun startVoice(selected: ConversationScope, lease: SessionLease) {
        voice = PetVoice(this, work, checkNotNull(chat), lease,
            current = { scope === selected && auth.productSessionLease(selected) == lease },
            pose = { pose ->
                voicePose = pose
                updatePose()
            }, notice = ::notice, cannotListen = ::disableWake)
    }

    private fun updatePose() {
        overlay?.pose(if (voicePose == PetPose.IDLE) chatPose else voicePose)
    }

    private fun disableWake() {
        stopVoice()
        try {
            updateNotification(wake = false)
            mutableState.value = PetState(visible = true, wakeEnabled = false)
        } catch (error: RuntimeException) {
            startFailed(error)
        }
    }

    private fun stopVoice() {
        voice?.close()
        voice = null
    }

    private fun updateNotification(wake: Boolean) {
        notifications.createNotificationChannel(NotificationChannel(CHANNEL, getString(R.string.pet_title), NotificationManager.IMPORTANCE_LOW))
        val stop = PendingIntent.getService(this, 0, Intent(this, PetService::class.java).setAction(HIDE), PendingIntent.FLAG_IMMUTABLE)
        val notification = Notification.Builder(this, CHANNEL).setSmallIcon(R.drawable.ic_tilde_mark)
            .setContentTitle(getString(R.string.pet_title))
            .setContentText(getString(if (wake) R.string.pet_wake_running else R.string.pet_overlay_running))
            .setOngoing(true).setOnlyAlertOnce(true).setVisibility(Notification.VISIBILITY_PRIVATE)
            .addAction(Notification.Action.Builder(null, getString(R.string.pet_stop), stop).build()).build()
        val foregroundTypes = ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE or
            (if (wake) ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE else 0)
        startForeground(NOTIFICATION_ID, notification, foregroundTypes)
        foreground = true
    }

    private fun openChat() {
        if (!Settings.canDrawOverlays(this)) return turnOff()
        runCatching { startActivity(quickChatIntent(this)) }.onFailure { notice(R.string.pet_open_failed) }
    }

    private fun startFailed(error: Throwable) {
        AppLog.warn("PetService", error, "Pet overlay could not start")
        notice(R.string.pet_open_failed)
        turnOff()
    }

    private fun notice(@StringRes message: Int) {
        Toast.makeText(this, message, Toast.LENGTH_SHORT).show()
    }

    private fun turnOff() {
        clear()
        if (foreground) {
            stopForeground(STOP_FOREGROUND_REMOVE)
            foreground = false
        }
        stopSelf()
    }

    private fun clear() {
        if (watchingPermission) appOps.stopWatchingMode(permissionChanged)
        watchingPermission = false
        scope = null
        stopVoice()
        chatUpdates?.cancel()
        chatUpdates = null
        chat?.close()
        chat = null
        chatPose = PetPose.IDLE
        overlay?.close()
        overlay = null
        mutableState.value = PetState()
    }

    override fun onConfigurationChanged(newConfig: Configuration) {
        super.onConfigurationChanged(newConfig)
        overlay?.fit()
    }

    override fun onDestroy() {
        work.cancel()
        clear()
        super.onDestroy()
    }

    companion object {
        private const val CHANNEL = "tilde.pet"
        private const val NOTIFICATION_ID = 4
        private const val SHOW = "pet.show"
        private const val HIDE = "pet.hide"
        private const val WAKE = "pet.wake"
        private const val GENERATION = "pet.generation"
        private val mutableState = MutableStateFlow(PetState())
        internal val state = mutableState.asStateFlow()

        internal fun hasMicrophone(context: Context): Boolean =
            ContextCompat.checkSelfPermission(context, Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED

        internal fun show(context: Context, scope: ConversationScope, wake: Boolean) {
            // Settings calls from a resumed activity. A revoked permission or changed account can
            // reject this request before promotion without leaving a pending foreground start.
            context.startService(Intent(context, PetService::class.java).setAction(SHOW)
                .putExtra(WAKE, wake).putExtra(GENERATION, scope.generation))
        }

        internal fun hide(context: Context) {
            context.stopService(Intent(context, PetService::class.java))
        }
    }
}

internal data class PetState(val visible: Boolean = false, val wakeEnabled: Boolean = false)
