package local.tilde.android.quickchat

import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.service.quicksettings.Tile
import android.service.quicksettings.TileService
import local.tilde.android.MainActivity

internal const val EXTRA_QUICK_CHAT = "local.tilde.android.extra.QUICK_CHAT"

// Keep the same task identity as a regular launcher start, including on a cold launch.
internal fun quickChatIntent(context: Context): Intent = Intent(Intent.ACTION_MAIN)
    .setClass(context, MainActivity::class.java)
    .addCategory(Intent.CATEGORY_LAUNCHER)
    .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_REORDER_TO_FRONT)
    .putExtra(EXTRA_QUICK_CHAT, true)
    .putExtra("login", true)

/** Opens the current workspace's chat when the user taps the Quick Settings tile. */
class QuickChatTileService : TileService() {
    override fun onStartListening() {
        super.onStartListening()
        qsTile?.apply {
            state = Tile.STATE_INACTIVE
            updateTile()
        }
    }

    override fun onClick() {
        super.onClick()
        if (isLocked) unlockAndRun(::openChat) else openChat()
    }

    private fun openChat() {
        val launch = PendingIntent.getActivity(this, REQUEST_QUICK_CHAT, quickChatIntent(this), PendingIntent.FLAG_IMMUTABLE)
        startActivityAndCollapse(launch)
    }

    private companion object {
        // The background reply notification also uses a launcher intent, with request code 0.
        const val REQUEST_QUICK_CHAT = 1
    }
}
