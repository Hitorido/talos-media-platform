package com.hitorido.talos.kotatsu

import com.fasterxml.jackson.module.kotlin.jacksonObjectMapper
import org.junit.jupiter.api.AfterEach
import org.junit.jupiter.api.Assertions.assertEquals
import org.junit.jupiter.api.Assertions.assertTrue
import org.junit.jupiter.api.BeforeEach
import org.junit.jupiter.api.Test
import java.net.URI
import java.net.http.HttpClient
import java.net.http.HttpRequest
import java.net.http.HttpResponse
import java.time.Duration
import java.util.UUID

class KotatsuHttpServiceTest {
    private val token = "kotatsu-service-test-token-0123456789abcdef"
    private val client = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(10)).build()
    private lateinit var service: KotatsuHttpService
    private val mapper = jacksonObjectMapper()

    @BeforeEach
    fun startService() {
        service = KotatsuHttpService(0, token).also { it.start() }
    }

    @AfterEach
    fun stopService() {
        service.close()
    }

    @Test
    fun healthIsPublicAndReportsCatalogSize() {
        val response = request("GET", "/health", authenticated = false)
        assertEquals(200, response.statusCode())
        assertEquals("ok", mapper.readTree(response.body().decodeToString()).get("status").asText())
        assertTrue(mapper.readTree(response.body().decodeToString()).get("sources").asInt() > 1_000)
    }

    @Test
    fun catalogRequiresAuthenticationAndContainsMangaDex() {
        assertEquals(401, request("GET", "/v1/sources", authenticated = false).statusCode())
        assertEquals(401, request("GET", "/v1/sources", bearer = "wrong-token").statusCode())
        val response = request("GET", "/v1/sources")
        assertEquals(200, response.statusCode())
        val sources = mapper.readTree(response.body().decodeToString()).get("sources")
        assertTrue(sources.any { it.get("id").asText() == "MANGADEX" })
    }

    @Test
    fun protectedReadRoutesRejectMissingAuthentication() {
        val reference = UUID.randomUUID().toString()
        val paths = listOf(
            "/v1/search",
            "/v1/details",
            "/v1/chapters",
            "/v1/pages",
            "/v1/images/$reference",
        )
        for (path in paths) {
            val method = if (path.endsWith(reference)) "GET" else "POST"
            assertEquals(401, request(method, path, body = "{}", authenticated = false).statusCode(), path)
            assertEquals(401, request(method, path, body = "{}", bearer = "wrong-token").statusCode(), path)
        }
    }

    @Test
    fun searchValidatesJsonSourceAndQuery() {
        assertEquals(400, request("POST", "/v1/search", body = "{").statusCode())
        assertEquals(
            400,
            jsonPost("/v1/search", """{"sourceId":"bad!","query":"x"}""").statusCode(),
        )
        assertEquals(
            400,
            jsonPost("/v1/search", """{"sourceId":"MANGADEX","query":" "}""").statusCode(),
        )
        assertEquals(
            400,
            jsonPost("/v1/search", """{"sourceId":"ANIBEL","query":"x"}""").statusCode(),
        )
    }

    @Test
    fun readerRoutesValidateReferencesAndReturnNotFoundForExpiredReferences() {
        val invalid = "not-a-uuid"
        val validButUnknown = UUID.randomUUID().toString()
        val body = """{"sourceId":"MANGADEX","reference":"$invalid"}"""
        for (path in listOf("/v1/details", "/v1/chapters", "/v1/pages")) {
            assertEquals(400, jsonPost(path, body).statusCode(), path)
            val unknownBody = """{"sourceId":"MANGADEX","reference":"$validButUnknown"}"""
            assertEquals(404, jsonPost(path, unknownBody).statusCode(), path)
        }
        assertEquals(400, request("GET", "/v1/images/$invalid").statusCode())
        assertEquals(404, request("GET", "/v1/images/$validButUnknown").statusCode())
    }

    @Test
    fun unknownRoutesReturnNotFound() {
        assertEquals(404, request("GET", "/v1/not-a-route").statusCode())
    }

    private fun jsonPost(path: String, body: String) = request(
        method = "POST",
        path = path,
        body = body,
        contentType = "application/json",
    )

    private fun request(
        method: String,
        path: String,
        body: String? = null,
        contentType: String? = null,
        authenticated: Boolean = true,
        bearer: String = token,
    ): HttpResponse<ByteArray> {
        val builder = HttpRequest.newBuilder()
            .uri(URI.create("http://127.0.0.1:${service.boundPort}$path"))
            .timeout(Duration.ofSeconds(40))
        if (authenticated) builder.header("Authorization", "Bearer $bearer")
        if (contentType != null) builder.header("Content-Type", contentType)
        val publisher = body?.let(HttpRequest.BodyPublishers::ofString) ?: HttpRequest.BodyPublishers.noBody()
        builder.method(method, publisher)
        return client.send(builder.build(), HttpResponse.BodyHandlers.ofByteArray())
    }
}