package com.hitorido.talos.kotatsu

import com.fasterxml.jackson.module.kotlin.jacksonObjectMapper
import org.junit.jupiter.api.Assertions.assertTrue
import org.junit.jupiter.api.Assumptions.assumeTrue
import org.junit.jupiter.api.Test
import java.net.URI
import java.net.http.HttpClient
import java.net.http.HttpRequest
import java.net.http.HttpResponse
import java.time.Duration

class MangaDexReadingE2ETest {
    @Test
    fun searchDetailsChaptersPagesAndImage() {
        assumeTrue(System.getenv("KOTATSU_RUN_LIVE_TESTS") == "true", "Set KOTATSU_RUN_LIVE_TESTS=true to run the real-source test")
        val token = "kotatsu-live-test-token-0123456789abcdef"
        val service = KotatsuHttpService(0, token).also { it.start() }
        try {
            val client = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(15)).build()
            val base = "http://127.0.0.1:${service.boundPort}"
            val mapper = jacksonObjectMapper()
            val search = post(client, base, token, "/v1/search", """{"sourceId":"MANGADEX","query":"One Piece"}""")
            val searchResults = mapper.readTree(search.body()).get("results")
            assertTrue(searchResults.size() > 0, "MangaDex search should return One Piece results")

            val noResults = post(
                client,
                base,
                token,
                "/v1/search",
                """{"sourceId":"MANGADEX","query":"TalosZZZNoSuchManga20261115"}""",
            )
            assertTrue(mapper.readTree(noResults.body()).get("results").isEmpty, "Unknown title should return an empty list")

            val mangaReference = searchResults[0].get("reference").asText()

            val details = post(client, base, token, "/v1/details", referenceBody("MANGADEX", mangaReference))
            val manga = mapper.readTree(details.body()).get("manga")
            assertTrue(manga.get("title").asText().isNotBlank())
            val chapters = mapper.readTree(details.body()).get("chapters")
            assertTrue(chapters.size() > 0, "MangaDex details should include chapters")
            val chapterReference = chapters[0].get("reference").asText()

            val chapterList = post(client, base, token, "/v1/chapters", referenceBody("MANGADEX", mangaReference))
            assertTrue(mapper.readTree(chapterList.body()).get("chapters").size() > 0)
            val pagesResponse = post(client, base, token, "/v1/pages", referenceBody("MANGADEX", chapterReference))
            val pages = mapper.readTree(pagesResponse.body()).get("pages")
            assertTrue(pages.size() > 0, "MangaDex chapter should have pages")
            val pageReference = pages[0].get("reference").asText()

            val imageRequest = HttpRequest.newBuilder()
                .uri(URI.create("$base/v1/images/$pageReference"))
                .header("Authorization", "Bearer $token")
                .timeout(Duration.ofSeconds(45))
                .GET()
                .build()
            val image = client.send(imageRequest, HttpResponse.BodyHandlers.ofByteArray())
            assertTrue(image.statusCode() == 200, "Image status was ${image.statusCode()}")
            assertTrue(image.headers().firstValue("Content-Type").orElse("").startsWith("image/"))
            assertTrue(image.body().size > 100, "Image response should contain image bytes")
        } finally {
            service.close()
        }
    }

    private fun post(client: HttpClient, base: String, token: String, path: String, body: String): HttpResponse<String> {
        val request = HttpRequest.newBuilder()
            .uri(URI.create(base + path))
            .header("Authorization", "Bearer $token")
            .header("Content-Type", "application/json")
            .timeout(Duration.ofSeconds(60))
            .POST(HttpRequest.BodyPublishers.ofString(body))
            .build()
        return client.send(request, HttpResponse.BodyHandlers.ofString())
    }

    private fun referenceBody(sourceId: String, reference: String) =
        """{"sourceId":"$sourceId","reference":"$reference"}"""
}