package sh.paseo.unifiedpush

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Test
import java.nio.charset.StandardCharsets

class UnifiedPushPayloadTest {
  @Test
  fun parsesTitleBodyAndData() {
    val raw = """{"title":"Agent finished","body":"Ready for review","data":{"serverId":"srv-1","agentId":"agent-2"}}"""
      .toByteArray(StandardCharsets.UTF_8)

    val parsed = parseUnifiedPushPayload(raw)

    assertNotNull(parsed)
    assertEquals("Agent finished", parsed!!.title)
    assertEquals("Ready for review", parsed.body)
    assertEquals("srv-1", parsed.data?.optString("serverId"))
    assertEquals("agent-2", parsed.data?.optString("agentId"))
  }

  @Test
  fun fallsBackToAppNameWhenTitleIsMissing() {
    val raw = """{"body":"Needs approval"}""".toByteArray(StandardCharsets.UTF_8)

    val parsed = parseUnifiedPushPayload(raw)

    assertNotNull(parsed)
    assertEquals("Paseo", parsed!!.title)
    assertEquals("Needs approval", parsed.body)
    assertNull(parsed.data)
  }

  @Test
  fun rejectsEmptyOrMalformedPayloads() {
    assertNull(parseUnifiedPushPayload(ByteArray(0)))
    assertNull(parseUnifiedPushPayload("not json".toByteArray(StandardCharsets.UTF_8)))
    assertNull(parseUnifiedPushPayload("""{"title":"  ","body":""}""".toByteArray(StandardCharsets.UTF_8)))
  }
}
