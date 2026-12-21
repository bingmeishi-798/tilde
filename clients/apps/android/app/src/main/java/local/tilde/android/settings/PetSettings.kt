package local.tilde.android.settings

import android.Manifest
import android.content.ActivityNotFoundException
import android.content.Intent
import android.net.Uri
import android.provider.Settings
import android.view.View
import androidx.activity.ComponentActivity
import androidx.activity.result.contract.ActivityResultContracts
import androidx.lifecycle.lifecycleScope
import androidx.lifecycle.withResumed
import kotlinx.coroutines.launch
import local.tilde.android.R
import local.tilde.android.auth.AuthRepository
import local.tilde.android.auth.ConversationScope
import local.tilde.android.pet.PetService

/** System permission handoff for the user's explicit settings actions. */
internal class PetSettings(
    private val activity: ComponentActivity,
    private val auth: AuthRepository,
    private val notice: (String, Boolean) -> Unit,
) {
    val state get() = PetService.state
    private val packageUri get() = Uri.fromParts("package", activity.packageName, null)
    private var pendingOverlay: ConversationScope? = null
    private var pendingWake: ConversationScope? = null

    private val overlayPermission = activity.registerForActivityResult(ActivityResultContracts.StartActivityForResult()) {
        val target = pendingOverlay
        pendingOverlay = null
        if (target != null && Settings.canDrawOverlays(activity)) startWhenResumed(target, wake = false)
    }
    private val microphonePermission = activity.registerForActivityResult(ActivityResultContracts.RequestPermission()) { granted ->
        val target = pendingWake
        pendingWake = null
        if (target != null && granted && state.value.visible) startWhenResumed(target, wake = true)
        if (!granted) notice(activity.getString(R.string.pet_microphone_unavailable), true)
    }

    fun setOverlay(enabled: Boolean) {
        if (!enabled) return PetService.hide(activity)
        val target = auth.conversationScope.value ?: return
        if (Settings.canDrawOverlays(activity)) return startWhenResumed(target, wake = false)
        try {
            pendingOverlay = target
            overlayPermission.launch(Intent(Settings.ACTION_MANAGE_OVERLAY_PERMISSION, packageUri))
        } catch (_: ActivityNotFoundException) {
            pendingOverlay = null
            notice(activity.getString(R.string.pet_open_failed), true)
        }
    }

    fun setWake(enabled: Boolean) {
        if (!state.value.visible) return
        val target = auth.conversationScope.value ?: return
        if (!enabled || PetService.hasMicrophone(activity)) return startWhenResumed(target, wake = enabled)
        pendingWake = target
        microphonePermission.launch(Manifest.permission.RECORD_AUDIO)
    }

    private fun startWhenResumed(selected: ConversationScope, wake: Boolean) {
        activity.lifecycleScope.launch {
            activity.lifecycle.withResumed {
                if (auth.conversationScope.value !== selected || wake && !state.value.visible) return@withResumed
                runCatching { PetService.show(activity, selected, wake) }.onFailure {
                    notice(activity.getString(R.string.pet_open_failed), true)
                }
            }
        }
    }
}

internal class PetSettingsPage(private val host: SettingsHost) : SettingsPage {
    override val key = KEY
    private val activity = host.activity
    private val layout = SettingsPageLayout(activity, activity.getString(R.string.pet_title)) { host.back() }
    override val view: View = layout
    private val overlaySwitch = SettingsSwitch(activity)
    private val wakeSwitch = SettingsSwitch(activity)
    private val overlay = SettingsRow(activity, R.drawable.ic_tilde_mark, activity.getString(R.string.pet_overlay))
        .trailing(overlaySwitch).onClick { host.pet.setOverlay(!overlaySwitch.checked) }
    private val wake = SettingsRow(activity, R.drawable.ic_composer_mic, activity.getString(R.string.pet_wake))
        .trailing(wakeSwitch).onClick { host.pet.setWake(!wakeSwitch.checked) }

    init {
        layout.section(SettingsSection(activity, null).add(overlay).add(wake)
            .footer(activity.getString(R.string.pet_wake_description)), top = 0)
        var animate = false
        host.onRender(this) {
            val state = host.pet.state.value
            overlaySwitch.set(state.visible, animate = animate)
            wakeSwitch.set(state.wakeEnabled, animate = animate)
            wake.isEnabled = state.visible
            animate = true
        }
    }

    companion object { const val KEY = "desktop-pet" }
}
