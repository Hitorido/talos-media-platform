package com.hitorido.talos.kotatsu

import com.fasterxml.jackson.module.kotlin.jacksonObjectMapper
import com.fasterxml.jackson.module.kotlin.readValue
import com.fasterxml.jackson.core.JsonProcessingException
import com.microsoft.playwright.Playwright
import com.sun.net.httpserver.HttpExchange
import com.sun.net.httpserver.HttpServer
import kotlinx.coroutines.runBlocking
import okhttp3.Cookie
import okhttp3.CookieJar
import okhttp3.Dns
import okhttp3.Interceptor
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.Response
import org.koitharu.kotatsu.parsers.DirectParsersAccess
import org.koitharu.kotatsu.parsers.MangaLoaderContext
import org.koitharu.kotatsu.parsers.MangaParser
import org.koitharu.kotatsu.parsers.ParsersBundle
import org.koitharu.kotatsu.parsers.bitmap.Bitmap
import org.koitharu.kotatsu.parsers.bitmap.Rect
import org.koitharu.kotatsu.parsers.config.ConfigKey
import org.koitharu.kotatsu.parsers.config.MangaSourceConfig
import org.koitharu.kotatsu.parsers.model.Manga
import org.koitharu.kotatsu.parsers.model.MangaChapter
import org.koitharu.kotatsu.parsers.model.MangaPage
import org.koitharu.kotatsu.parsers.model.ParserMangaSource
import org.koitharu.kotatsu.parsers.model.MangaSource
import org.koitharu.kotatsu.parsers.model.SortOrder
import org.koitharu.kotatsu.parsers.core.ParsersBundleImpl
import org.koitharu.kotatsu.parsers.util.generateUid
import org.jsoup.HttpStatusException
import java.awt.image.BufferedImage
import java.net.InetSocketAddress
import java.net.InetAddress
import java.net.SocketTimeoutException
import java.security.MessageDigest
import java.util.concurrent.ArrayBlockingQueue
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.ThreadPoolExecutor
import java.util.concurrent.TimeUnit
import java.util.UUID
import java.io.ByteArrayOutputStream
import okhttp3.HttpUrl.Companion.toHttpUrlOrNull

private val mapper = jacksonObjectMapper()

private data class SearchBody(val sourceId: String = "", val query: String = "")
private data class ReferenceBody(val sourceId: String = "", val reference: String = "")
private data class ResolveBody(
    val sourceId: String = "",
    val stableId: Long = 0,
    val url: String = "",
    val publicUrl: String? = null,
    val title: String? = null,
)
private data class ParserSource(
    val id: String,
    val name: String,
    val locale: String,
    val contentType: String,
    val broken: Boolean,
    val domain: String,
)

private data class SearchItem(
    val reference: String,
    val id: Long,
    val title: String,
    val url: String,
    val publicUrl: String,
    val coverUrl: String?,
    val largeCoverUrl: String?,
    val description: String?,
    val authors: List<String>,
    val genres: List<String>,
    val contentType: String,
    val contentRating: String?,
    val status: String?,
)

private data class ChapterItem(
    val reference: String,
    val id: Long,
    val title: String,
    val number: Float,
    val volume: Int,
    val branch: String?,
    val scanlator: String?,
    val uploadDate: Long,
)

private data class PageItem(
    val reference: String,
    val id: Long,
    val pageNumber: Int,
    val previewUrl: String?,
)

private data class DetailsResponse(val manga: SearchItem, val chapters: List<ChapterItem>)
private data class StoredManga(val sourceId: String, val manga: Manga)
private data class StoredChapter(val sourceId: String, val mangaReference: String, val chapter: MangaChapter)
private data class StoredPage(val sourceId: String, val page: MangaPage, val url: String)

private val mangaReferences = ReferenceStore<StoredManga>()
private val chapterReferences = ReferenceStore<StoredChapter>()
private val pageReferences = ReferenceStore<StoredPage>(maximumEntries = 5_000, lifetimeMillis = TimeUnit.MINUTES.toMillis(30))

private class ReferenceStore<T>(
    private val maximumEntries: Int = 20_000,
    private val lifetimeMillis: Long = TimeUnit.HOURS.toMillis(2),
) {
    private data class Entry<T>(val value: T, val expiresAt: Long)
    private val values = LinkedHashMap<String, Entry<T>>()

    @Synchronized
    fun put(value: T): String {
        prune()
        while (values.size >= maximumEntries) values.remove(values.keys.first())
        val reference = UUID.randomUUID().toString()
        values[reference] = Entry(value, System.currentTimeMillis() + lifetimeMillis)
        return reference
    }

    @Synchronized
    fun get(reference: String): T? {
        prune()
        return values[reference]?.value
    }

    private fun prune() {
        val now = System.currentTimeMillis()
        values.entries.removeIf { it.value.expiresAt <= now }
    }
}

private class ParserHost : MangaLoaderContext() {
    @OptIn(DirectParsersAccess::class)
    override val parsers: ParsersBundle = ParsersBundleImpl
    override val cookieJar: CookieJar = MemoryCookieJar()
    override val httpClient: OkHttpClient = OkHttpClient.Builder()
        .cookieJar(cookieJar)
        .dns(PublicDns)
        .addInterceptor(SourceHeadersInterceptor(this))
        .addNetworkInterceptor(PublicHttpsGuard)
        .followSslRedirects(false)
        .callTimeout(java.time.Duration.ofSeconds(30))
        .build()

    @OptIn(DirectParsersAccess::class)
    fun parser(source: ParserMangaSource): MangaParser = parsers.newParser(source, this)

    @Suppress("OVERRIDE_DEPRECATION")
    override suspend fun evaluateJs(script: String): String? = evaluateJs("about:blank", script, 10_000)

    override suspend fun evaluateJs(baseUrl: String, script: String, timeout: Long): String? {
        val playwright = Playwright.create()
        try {
            val browser = playwright.chromium().launch()
            try {
                val page = browser.newPage()
                if (baseUrl.isNotBlank() && baseUrl != "about:blank") {
                    page.navigate(baseUrl, com.microsoft.playwright.Page.NavigateOptions().setTimeout(timeout.toDouble()))
                }
                val wrapped = "() => { $script }"
                return page.evaluate(wrapped)?.toString()
            } finally {
                browser.close()
            }
        } finally {
            playwright.close()
        }
    }

    override fun getConfig(source: MangaSource): MangaSourceConfig = object : MangaSourceConfig {
        override fun <T> get(key: ConfigKey<T>): T = key.defaultValue
    }

    override fun getDefaultUserAgent(): String =
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36"

    override fun redrawImageResponse(response: okhttp3.Response, redraw: (Bitmap) -> Bitmap): okhttp3.Response = response

    override fun createBitmap(width: Int, height: Int): Bitmap = AwtBitmap(
        BufferedImage(width, height, BufferedImage.TYPE_INT_ARGB),
    )
}

private class MemoryCookieJar : CookieJar {
    private val cookies = ConcurrentHashMap<String, Cookie>()

    override fun saveFromResponse(url: okhttp3.HttpUrl, responseCookies: List<Cookie>) {
        val now = System.currentTimeMillis()
        responseCookies.forEach { cookie ->
            val key = "${cookie.domain}:${cookie.name}"
            if (cookie.expiresAt <= now) cookies.remove(key) else cookies[key] = cookie
        }
        if (cookies.size > 5_000) {
            cookies.entries.removeIf { it.value.expiresAt <= now }
        }
    }

    override fun loadForRequest(url: okhttp3.HttpUrl): List<Cookie> {
        val now = System.currentTimeMillis()
        cookies.entries.removeIf { it.value.expiresAt <= now }
        return cookies.values.filter { it.matches(url) }
    }
}

private object PublicDns : Dns {
    override fun lookup(hostname: String): List<InetAddress> = Dns.SYSTEM.lookup(hostname).also { addresses ->
        require(addresses.isNotEmpty() && addresses.none(::isNonPublicAddress)) {
            "Source hostname resolved to a non-public address."
        }
    }
}

private fun isNonPublicAddress(address: InetAddress): Boolean {
    if (address.isAnyLocalAddress || address.isLoopbackAddress || address.isLinkLocalAddress ||
        address.isSiteLocalAddress || address.isMulticastAddress
    ) return true
    val bytes = address.address
    if (bytes.size == 4) {
        val first = bytes[0].toInt() and 0xff
        val second = bytes[1].toInt() and 0xff
        if (first == 0 || first == 10 || first == 127 || first >= 224) return true
        if (first == 100 && second in 64..127) return true
        if (first == 169 && second == 254) return true
        if (first == 172 && second in 16..31) return true
        if (first == 192 && (second == 0 || second == 168)) return true
        if (first == 198 && second in 18..19) return true
    }
    if (bytes.size == 16 && (bytes[0].toInt() and 0xfe) == 0xfc) return true
    return false
}

private object PublicHttpsGuard : Interceptor {
    override fun intercept(chain: Interceptor.Chain): Response {
        require(chain.request().url.isHttps) { "Only HTTPS source requests are permitted." }
        return chain.proceed(chain.request())
    }
}

private class SourceHeadersInterceptor(private val context: ParserHost) : Interceptor {
    override fun intercept(chain: Interceptor.Chain): Response {
        val request = chain.request()
        val source = request.tag(MangaSource::class.java) as? ParserMangaSource
            ?: return chain.proceed(request)
        val parser = context.parser(source)
        val headers = request.headers.newBuilder()
        parser.getRequestHeaders().forEach { (name, value) ->
            if (headers[name] == null) headers.add(name, value)
        }
        if (headers["User-Agent"] == null) headers.add("User-Agent", context.getDefaultUserAgent())
        if (headers["Referer"] == null) headers.add("Referer", "https://${parser.domain}/")
        val sourceRequest = request.newBuilder().headers(headers.build()).build()
        return parser.intercept(RequestOverrideChain(chain, sourceRequest))
    }
}

private class RequestOverrideChain(
    private val delegate: Interceptor.Chain,
    private val sourceRequest: Request,
) : Interceptor.Chain by delegate {
    override fun request(): Request = sourceRequest
}

private class AwtBitmap(private val image: BufferedImage) : Bitmap {
    override val width: Int get() = image.width
    override val height: Int get() = image.height

    override fun drawBitmap(sourceBitmap: Bitmap, src: Rect, dst: Rect) {
        val source = sourceBitmap as? AwtBitmap ?: error("Unsupported bitmap implementation")
        val graphics = image.createGraphics()
        try {
            graphics.drawImage(
                source.image.getSubimage(src.left, src.top, src.width, src.height),
                dst.left,
                dst.top,
                dst.width,
                dst.height,
                null,
            )
        } finally {
            graphics.dispose()
        }
    }
}

private val host = ParserHost()

@OptIn(DirectParsersAccess::class)
private fun getSource(sourceId: String) = host.parsers.findSource(sourceId)
    ?: throw IllegalArgumentException("Unknown Kotatsu Redo source.")

@OptIn(DirectParsersAccess::class)
private fun getParser(sourceId: String): MangaParser = host.parsers.newParser(getSource(sourceId), host)

private fun Manga.toSearchItem(reference: String) = SearchItem(
    reference = reference,
    id = id,
    title = title,
    url = url,
    publicUrl = publicUrl,
    coverUrl = coverUrl,
    largeCoverUrl = largeCoverUrl,
    description = description,
    authors = authors.toList(),
    genres = tags.map { it.title },
    contentType = getSource(source.name).contentType.name,
    contentRating = contentRating?.name,
    status = state?.name,
)

private fun requireSourceId(sourceId: String) {
    require(sourceId.matches(Regex("[A-Z0-9_]{2,64}"))) { "Invalid source id." }
}

private fun requireReference(reference: String) {
    require(runCatching { UUID.fromString(reference) }.isSuccess) { "Invalid reference." }
}

private fun chapterItems(sourceId: String, mangaReference: String, chapters: List<MangaChapter>) =
    chapters.map { chapter ->
        val reference = chapterReferences.put(StoredChapter(sourceId, mangaReference, chapter))
        ChapterItem(
            reference = reference,
            id = chapter.id,
            title = chapter.name,
            number = chapter.number,
            volume = chapter.volume,
            branch = chapter.branch,
            scanlator = chapter.scanlator,
            uploadDate = chapter.uploadDate,
        )
    }

private fun loadDetails(body: ReferenceBody): DetailsResponse {
    requireSourceId(body.sourceId)
    requireReference(body.reference)
    val stored = mangaReferences.get(body.reference) ?: throw NoSuchElementException("Manga reference expired.")
    require(stored.sourceId == body.sourceId) { "Manga reference does not match source." }
    val details = runBlocking { getParser(body.sourceId).getDetails(stored.manga) }
    val refreshedMangaReference = mangaReferences.put(StoredManga(body.sourceId, details))
    return DetailsResponse(
        manga = details.toSearchItem(refreshedMangaReference),
        chapters = chapterItems(body.sourceId, refreshedMangaReference, details.chapters.orEmpty()),
    )
}

private fun securePageUrl(value: String): String {
    val url = value.toHttpUrlOrNull() ?: throw IllegalArgumentException("Parser returned an invalid page URL.")
    require(url.isHttps && url.username.isEmpty() && url.password.isEmpty()) {
        "Parser page URLs must use HTTPS and cannot include credentials."
    }
    return url.toString()
}

private fun sendImage(exchange: HttpExchange, contentType: String, bytes: ByteArray) {
    exchange.responseHeaders.add("Content-Type", contentType)
    exchange.responseHeaders.add("Cache-Control", "private, max-age=60")
    exchange.responseHeaders.add("X-Content-Type-Options", "nosniff")
    exchange.sendResponseHeaders(200, bytes.size.toLong())
    exchange.responseBody.use { it.write(bytes) }
}

private fun loadImage(reference: String): Pair<String, ByteArray> {
    requireReference(reference)
    val stored = pageReferences.get(reference) ?: throw NoSuchElementException("Page reference expired.")
    val source = getSource(stored.sourceId)
    val request = Request.Builder()
        .url(securePageUrl(stored.url))
        .tag(MangaSource::class.java, source)
        .header("Accept", "image/avif,image/webp,image/png,image/jpeg,image/gif,*/*;q=0.5")
        .build()
    host.httpClient.newCall(request).execute().use { response ->
        if (!response.isSuccessful) {
            val status = when (response.code) {
                404, 410 -> 404
                429 -> 429
                else -> 502
            }
            throw ServiceException(status, "Source image request failed (HTTP ${response.code}).")
        }
        val body = response.body ?: throw ServiceException(502, "Source returned an empty image.")
        if (body.contentLength() > 20L * 1024 * 1024) throw ServiceException(413, "Image exceeds size limit.")
        val contentType = body.contentType()?.let { "${it.type}/${it.subtype}" }
            ?: throw ServiceException(502, "Source image has no content type.")
        require(contentType in setOf("image/jpeg", "image/png", "image/webp", "image/gif", "image/avif")) {
            "Source returned an unsupported image type."
        }
        val output = ByteArrayOutputStream()
        body.byteStream().use { input ->
            val buffer = ByteArray(16 * 1024)
            var total = 0
            while (true) {
                val count = input.read(buffer)
                if (count < 0) break
                total += count
                if (total > 20 * 1024 * 1024) throw ServiceException(413, "Image exceeds size limit.")
                output.write(buffer, 0, count)
            }
        }
        if (output.size() == 0) throw ServiceException(502, "Source returned an empty image.")
        return contentType to output.toByteArray()
    }
}

private class ServiceException(val status: Int, override val message: String) : RuntimeException(message)

private fun send(exchange: HttpExchange, status: Int, body: Any) {
    val bytes = mapper.writeValueAsBytes(body)
    exchange.responseHeaders.add("Content-Type", "application/json; charset=utf-8")
    exchange.responseHeaders.add("Cache-Control", "no-store")
    exchange.sendResponseHeaders(status, bytes.size.toLong())
    exchange.responseBody.use { it.write(bytes) }
}

private fun authorized(exchange: HttpExchange, token: String): Boolean {
    if (token.isBlank()) return false
    val provided = exchange.requestHeaders.getFirst("Authorization") ?: return false
    val expected = "Bearer $token"
    return MessageDigest.isEqual(provided.toByteArray(), expected.toByteArray())
}

private fun handle(exchange: HttpExchange, token: String) {
    try {
        val path = exchange.requestURI.path
        if (path == "/health" && exchange.requestMethod == "GET") {
            send(exchange, 200, mapOf("status" to "ok", "sources" to host.parsers.sources.size))
            return
        }
        if (!authorized(exchange, token)) {
            send(exchange, 401, mapOf("error" to "Unauthorized"))
            return
        }
        when {
            path == "/v1/sources" && exchange.requestMethod == "GET" -> {
                val sources = host.parsers.sources.mapNotNull { source ->
                    runCatching {
                        val parser = getParser(source.name)
                        ParserSource(
                            id = source.name,
                            name = source.title,
                            locale = source.locale,
                            contentType = source.contentType.name,
                            broken = source.isBroken,
                            domain = parser.domain,
                        )
                    }.getOrNull()
                }
                send(exchange, 200, mapOf("sources" to sources))
            }
            path == "/v1/search" && exchange.requestMethod == "POST" -> {
                val requestBytes = exchange.requestBody.use { it.readNBytes(16_385) }
                require(requestBytes.size <= 16_384) { "Request body is too large." }
                val body: SearchBody = mapper.readValue(requestBytes)
                require(body.sourceId.matches(Regex("[A-Z0-9_]{2,64}"))) { "Invalid source id." }
                require(body.query.isNotBlank() && body.query.length <= 160) { "Invalid search query." }
                val source = getSource(body.sourceId)
                require(!source.isBroken) { "This parser is marked broken upstream." }
                val filter = org.koitharu.kotatsu.parsers.model.MangaListFilter(
                    query = body.query.trim(),
                )
                val results = runBlocking {
                    getParser(body.sourceId).getList(0, SortOrder.RELEVANCE, filter)
                }
                send(exchange, 200, mapOf("results" to results.take(30).map { manga ->
                    manga.toSearchItem(mangaReferences.put(StoredManga(body.sourceId, manga)))
                }))
            }
            path == "/v1/details" && exchange.requestMethod == "POST" -> {
                val body: ReferenceBody = readBody(exchange)
                send(exchange, 200, loadDetails(body))
            }
            path == "/v1/chapters" && exchange.requestMethod == "POST" -> {
                val body: ReferenceBody = readBody(exchange)
                val details = loadDetails(body)
                send(exchange, 200, mapOf("chapters" to details.chapters))
            }
            path == "/v1/pages" && exchange.requestMethod == "POST" -> {
                val body: ReferenceBody = readBody(exchange)
                requireSourceId(body.sourceId)
                requireReference(body.reference)
                val stored = chapterReferences.get(body.reference)
                    ?: throw NoSuchElementException("Chapter reference expired.")
                require(stored.sourceId == body.sourceId) { "Chapter reference does not match source." }
                val parser = getParser(body.sourceId)
                val parserPages = runBlocking { parser.getPages(stored.chapter) }
                val pages = parserPages.mapIndexed { index, page ->
                    require(page.source.name == body.sourceId) { "Parser returned a page for another source." }
                    val url = securePageUrl(runBlocking { parser.getPageUrl(page) })
                    PageItem(
                        reference = pageReferences.put(StoredPage(body.sourceId, page, url)),
                        id = page.id,
                        pageNumber = index + 1,
                        previewUrl = null,
                    )
                }
                send(exchange, 200, mapOf("pages" to pages))
            }
            path == "/v1/resolve" && exchange.requestMethod == "POST" -> {
                val body: ResolveBody = readResolveBody(exchange)
                send(exchange, 200, resolveMangaByStableId(body))
            }
            path.startsWith("/v1/images/") && exchange.requestMethod == "GET" -> {
                val imageReference = path.removePrefix("/v1/images/")
                val (contentType, bytes) = loadImage(imageReference)
                sendImage(exchange, contentType, bytes)
            }
            else -> send(exchange, 404, mapOf("error" to "Not found"))
        }
    } catch (error: JsonProcessingException) {
        send(exchange, 400, mapOf("error" to "Malformed JSON request."))
    } catch (error: ServiceException) {
        send(exchange, error.status, mapOf("error" to error.message))
    } catch (error: NoSuchElementException) {
        send(exchange, 404, mapOf("error" to (error.message ?: "Reference not found.")))
    } catch (error: HttpStatusException) {
        val status = when (error.statusCode) {
            404, 410 -> 404
            429 -> 429
            else -> 502
        }
        send(exchange, status, mapOf("error" to "Source request failed (HTTP ${error.statusCode})."))
    } catch (error: SocketTimeoutException) {
        send(exchange, 504, mapOf("error" to "Source request timed out."))
    } catch (error: UnsupportedOperationException) {
        send(exchange, 501, mapOf("error" to "This parser requires an unsupported host capability."))
    } catch (error: IllegalArgumentException) {
        send(exchange, 400, mapOf("error" to (error.message ?: "Invalid request")))
    } catch (error: Throwable) {
        System.err.println("[kotatsu] ${error.javaClass.simpleName}: ${error.message}")
        send(exchange, 502, mapOf("error" to "Parser request failed."))
    } finally {
        exchange.close()
    }
}

private fun readBody(exchange: HttpExchange): ReferenceBody {
    val requestBytes = exchange.requestBody.use { it.readNBytes(16_385) }
    require(requestBytes.size <= 16_384) { "Request body is too large." }
    return mapper.readValue(requestBytes)
}

private fun readResolveBody(exchange: HttpExchange): ResolveBody {
    val requestBytes = exchange.requestBody.use { it.readNBytes(16_385) }
    require(requestBytes.size <= 16_384) { "Request body is too large." }
    return mapper.readValue(requestBytes)
}

@OptIn(org.koitharu.kotatsu.parsers.InternalParsersApi::class)
private fun resolveMangaByStableId(body: ResolveBody): DetailsResponse {
    requireSourceId(body.sourceId)
    require(body.stableId != 0L) { "Invalid stable manga id." }
    val normalizedUrl = body.url.trim()
    require(normalizedUrl.isNotBlank() && normalizedUrl.length <= 2048) { "Invalid manga url." }
    val source = getSource(body.sourceId)
    require(!source.isBroken) { "This parser is marked broken upstream." }
    val parser = getParser(body.sourceId)
    val expectedId = parser.generateUid(normalizedUrl)
    require(expectedId == body.stableId) { "Stable ID does not match manga URL for this source." }

    val reconstructed = Manga(
        id = body.stableId,
        title = body.title?.trim().orEmpty(),
        altTitles = emptySet(),
        url = normalizedUrl,
        publicUrl = body.publicUrl?.trim().orEmpty(),
        rating = -1f,
        contentRating = null,
        coverUrl = null,
        tags = emptySet(),
        state = null,
        authors = emptySet(),
        largeCoverUrl = null,
        description = null,
        chapters = null,
        source = source,
    )
    val details = runBlocking { parser.getDetails(reconstructed) }
    val refreshedMangaReference = mangaReferences.put(StoredManga(body.sourceId, details))

    return DetailsResponse(
        manga = details.toSearchItem(refreshedMangaReference),
        chapters = chapterItems(body.sourceId, refreshedMangaReference, details.chapters.orEmpty()),
    )
}

internal class KotatsuHttpService(port: Int, private val token: String) : AutoCloseable {
    private val executor = ThreadPoolExecutor(
        8,
        8,
        0L,
        TimeUnit.MILLISECONDS,
        ArrayBlockingQueue(64),
        ThreadPoolExecutor.CallerRunsPolicy(),
    )
    private val server = HttpServer.create(InetSocketAddress("0.0.0.0", port), 32).apply {
        this.executor = executor
        createContext("/") { exchange -> handle(exchange, token) }
    }

    init {
        require(token.length >= 32) { "KOTATSU_INTERNAL_TOKEN must contain at least 32 characters." }
    }

    val boundPort: Int get() = server.address.port

    fun start() = server.start()

    override fun close() {
        server.stop(5)
        executor.shutdown()
        if (!executor.awaitTermination(20, TimeUnit.SECONDS)) executor.shutdownNow()
    }
}

fun main() {
    val token = System.getenv("KOTATSU_INTERNAL_TOKEN").orEmpty()
    val portValue = System.getenv("PORT")?.takeIf(String::isNotBlank) ?: "10000"
    val port = requireNotNull(portValue.toIntOrNull()) { "PORT must be an integer." }
    require(port in 1..65_535) { "PORT must be between 1 and 65535." }
    val service = KotatsuHttpService(port, token)
    Runtime.getRuntime().addShutdownHook(Thread({ service.close() }, "kotatsu-http-shutdown"))
    service.start()
    println("[kotatsu] private parser service listening on $port (${host.parsers.sources.size} source entries)")
}