package local.tilde.android.phone

import android.content.ActivityNotFoundException
import android.content.Context
import android.content.Intent
import android.net.Uri
import local.tilde.android.conversation.MobileOperation

internal object ServiceHandoff {
    fun intent(action: MobileOperation.OpenService): Intent {
        val uri = when (action.destination) {
            MobileOperation.Destination.TAOBAO_ORDERS -> Uri.parse("https://buyertrade.taobao.com/trade/itemlist/list_bought_items.htm")
            MobileOperation.Destination.TAOBAO_SEARCH -> Uri.parse("https://s.taobao.com/search").buildUpon()
                .apply { action.query?.let { appendQueryParameter("q", it) } }.build()
            MobileOperation.Destination.RAILWAY_TICKETS -> Uri.parse("https://www.12306.cn/index/")
        }
        return Intent(Intent.ACTION_VIEW, uri).addCategory(Intent.CATEGORY_BROWSABLE)
    }

    fun open(context: Context, action: MobileOperation.OpenService): MobileActionResult = try {
        context.startActivity(intent(action))
        MobileActionResult("opened")
    } catch (_: ActivityNotFoundException) {
        MobileActionResult("unavailable")
    } catch (_: SecurityException) {
        MobileActionResult("unavailable")
    } catch (_: RuntimeException) {
        MobileActionResult("unknown")
    }
}
