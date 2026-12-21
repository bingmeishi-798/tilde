package local.tilde.android.phone

import android.app.Application
import android.content.Intent
import local.tilde.android.conversation.MobileOperation
import org.junit.Assert.assertEquals
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35], application = Application::class)
class ServiceHandoffTest {
    @Test fun `order history opens the official Taobao buyer site`() {
        val intent = ServiceHandoff.intent(MobileOperation.OpenService(MobileOperation.Destination.TAOBAO_ORDERS, null))
        assertEquals(Intent.ACTION_VIEW, intent.action)
        assertEquals("https://buyertrade.taobao.com/trade/itemlist/list_bought_items.htm", intent.dataString)
    }

    @Test fun `a search term stays within the fixed Taobao destination`() {
        val search = "杯子&redirect=https://example.com"
        val intent = ServiceHandoff.intent(MobileOperation.OpenService(MobileOperation.Destination.TAOBAO_SEARCH, search))
        assertEquals(Intent.ACTION_VIEW, intent.action)
        val uri = requireNotNull(intent.data)
        assertEquals("https", uri.scheme)
        assertEquals("s.taobao.com", uri.host)
        assertEquals("/search", uri.path)
        assertEquals(setOf("q"), uri.queryParameterNames)
        assertEquals(search, uri.getQueryParameter("q"))
    }
}
