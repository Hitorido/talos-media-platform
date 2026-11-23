# Talos Kotatsu Redo Parser Service

JVM service that hosts the GPL-3.0 Kotatsu Redo parser library behind Talos's Node content gateway. It is configured as a Render web service for HTTP health checks, so it has a public hostname; only `/health` is unauthenticated and all parser API routes require the internal bearer token. App clients must continue using the Node gateway.

## Runtime

- Java 21
- Gradle 9.8.1 (pinned by the included wrapper)
- Kotatsu Redo parser commit `c429dceb0a8232dbffe150c6b94ad95fd7ef544a`
- `KOTATSU_INTERNAL_TOKEN`, shared only with the Talos Node backend
- `PORT`, default `10000`

## Run locally

From this directory in PowerShell:

```powershell
$env:KOTATSU_INTERNAL_TOKEN = 'replace-with-a-private-token-at-least-32-characters-long'
./gradlew.bat run
```

Build with `./gradlew.bat build`.

## API

- `GET /health` reports service status and parser source count. It is intentionally unauthenticated for Render health checks.
- `GET /v1/sources` returns source IDs, locale, content type, domain, and upstream broken status. Requires `Authorization: Bearer <KOTATSU_INTERNAL_TOKEN>`.
- `POST /v1/search` accepts `{"sourceId":"MANGADEX","query":"One Piece"}` and returns normalized manga results. Requires the same authorization header. Broken upstream parsers are rejected.

## Render Deployment

No local Docker installation is required. Render builds the image remotely from GitHub using the repository-root `render.yaml`. The Blueprint sets `rootDir: kotatsu-service`, `dockerfilePath: Dockerfile`, and `dockerContext: .`, so the build context excludes the other Talos projects. It targets branch `main`, Oregon, a `1c-2g` plan, disables automatic deploys, and configures `/health` as the HTTP health check. Change the branch and region in `render.yaml` to match your GitHub branch and the Talos Node service's region.

The Dockerfile is multi-stage. Gradle/JDK are used only in the build stage; the runtime image is Playwright Java 1.58.0 on Ubuntu Noble with JDK 21 and browser dependencies. The runtime drops to the image's `pwuser`, binds on `0.0.0.0:$PORT` (fallback `10000`), uses container-aware JVM memory settings, and has both a Docker `HEALTHCHECK` and Render HTTP health endpoint. No secret is copied into either image stage.

**Browser isolation limitation:** Playwright documents its Java image primarily for testing/development and cautions against visiting untrusted websites. Kotatsu parsers navigate third-party sources. Running Chromium as `pwuser` avoids root execution but is not a complete isolation boundary. Keep this as a dedicated service, route calls only from the Node gateway with the bearer token, and review network egress/browser sandbox requirements before production use.

### Create the Render service

1. In Render, choose **New → Blueprint**, connect the Talos GitHub repository, and select the branch containing `render.yaml` (currently `main`).
2. Review the proposed `talos-kotatsu-parser` web service. The Blueprint selects Docker runtime and scopes the build to `kotatsu-service`; do not change the Dockerfile path (`Dockerfile`) or context (`.`) unless you also change the Blueprint.
3. Keep the service in the same Render region and workspace as the Node backend if you plan to use private networking. The configured initial region is Oregon; change it to the Node service's region if needed.
4. The Blueprint generates `KOTATSU_INTERNAL_TOKEN` in Render. Keep it private; do not paste it into source files, build arguments, or logs. `PORT=10000` is configured, and the app accepts Render's assigned `PORT` with a local fallback of `10000`.
5. Confirm the health-check path is `/health` and the plan is at least `1c-2g`. Playwright/Chromium adds native memory use; the service is not sized for a 512 MB plan.
6. Create/sync the Blueprint when you are ready. Automatic deploys are off; use **Manual Deploy → Deploy latest commit** when you intentionally want Render to build the image remotely.
7. Inspect the service's **Events** and **Logs** for image-build, startup, health-check, and parser errors.

No Render service has been created or deployed as part of this work.

### Connect the Talos Node backend

The Node backend must remain the public application gateway. Do not point the Expo app at this JVM service.

- **Preferred, private-network address:** If the Node and JVM services are in the same Render workspace and region, use the JVM service's Internal Address from Render's **Connect** panel, typically `http://talos-kotatsu-parser:10000`. Set the Node service's `KOTATSU_PARSER_URL` to that address and its `KOTATSU_PARSER_TOKEN` to the same value as the JVM service's `KOTATSU_INTERNAL_TOKEN`. This web service still has a public hostname, but the Node-to-JVM traffic can stay on Render's private network.
- **Fallback, public URL:** If private networking is unavailable because the services are in different workspaces or regions, set `KOTATSU_PARSER_URL` to `https://talos-kotatsu-parser.onrender.com` and keep the same strong bearer token. Only `/health` is unauthenticated; catalog and search endpoints require the token. Prefer private networking when possible.

The internal API contract is:

- `GET /health`
- `GET /v1/sources` with `Authorization: Bearer <token>`
- `POST /v1/search` with the same header and JSON `{"sourceId":"MANGADEX","query":"One Piece"}`

The Node-to-JVM adapter is not implemented in this service-only task. The variables above are deployment requirements for that future bridge, not evidence that Talos currently calls these endpoints.

### Verify a deployment

In PowerShell, replace the URL with the service's public URL, or run these requests from the Node service when using its private URL:

```powershell
$base = 'https://talos-kotatsu-parser.onrender.com'
$headers = @{ Authorization = "Bearer $env:KOTATSU_INTERNAL_TOKEN" }
Invoke-RestMethod "$base/health"
Invoke-RestMethod "$base/v1/sources" -Headers $headers
$body = @{ sourceId = 'MANGADEX'; query = 'One Piece' } | ConvertTo-Json -Compress
Invoke-RestMethod "$base/v1/search" -Method Post -Headers $headers -ContentType 'application/json' -Body $body
```

To test authentication, repeat the catalog request without `-Headers $headers`; it should return 401. A valid search for MangaDex/One Piece should return results. This service currently has no details, chapters, or image routes.

For startup failures, check that the generated secret is at least 32 characters, the assigned port is available, and the JVM service is in the same region/workspace as its Node caller when using an internal URL. A 401 indicates missing or mismatched bearer tokens. A 502 indicates the parser failed upstream; inspect the server log for the sanitized parser error. The health endpoint deliberately reports only status and source count.

Render's Docker image build and container health have not been run from this machine because Docker is not installed. They remain to be verified by the first Render deploy; no container or production test is claimed here.

## Limitations and Licensing

The catalog contains sources marked broken upstream. Catalog presence is not a claim that a source works. JavaScript evaluation uses headless Chromium. Kotatsu's separate WebView request-interception hook is not implemented yet, so sources requiring that hook can fail. CAPTCHA or access-control challenges are not bypassed. The current service exposes source catalog and search only; it does not yet expose details, chapters, or page-image delivery.

The included Kotatsu Redo parser library is GPL-3.0. When distributing the service/container, preserve its license and notices and provide the corresponding covered source and modifications under the license terms.
