# Depot Booking

Book an hour at one of three loading bays. The full stack version uses React, ASP.NET Core and PostgreSQL. PostgreSQL enforces one booking per date, bay and hour within each browser workspace. Two tabs in the same workspace can try the same slot and see one booking succeed.

[Try the full stack demo](https://depot-live.artemislab.co.uk/). Bookings are saved in PostgreSQL for your browser workspace.

[Try the browser demo](https://depot.artemislab.co.uk/). Demo bookings stay in IndexedDB. The unique slot key demonstrates the same conflict in two tabs without a server account.

Future bookings can be cancelled and booked again. Cancellation checks the booking ID so an older tab cannot cancel a replacement.
Move a booking to a different slot on the same day. If the new slot is taken, the original reservation stays in place. A successful move gives the replacement its own ID.

Download the displayed day's bookings across all bays as CSV. Rows are sorted by bay and UK start time. The export includes the date, bay, start time and load reference.

## Run locally

Use .NET 10, Node 22.12+ and a separate local PostgreSQL database. Set the connection string in the environment as `ConnectionStrings__Depot`. The API creates its bookings table when it starts. Reading the schedule or making a reservation renews the same 15-day HttpOnly workspace cookie.

    cd web
    npm ci
    npm run build
    cd ../api
    dotnet run --urls http://127.0.0.1:4186

Open http://127.0.0.1:4186. Times are in UK local time and bookings are open for the next 14 days. Use fictional load references.

For Docker Compose, put a private URL-safe DEPOT_DB_PASSWORD in a local .env file, run docker compose up --build and open http://localhost:4186.

Build the static browser demo with npm run build:demo from web.

The browser checks run the demo on loopback. Install Chromium and WebKit with npx playwright install --only-shell chromium webkit from web, then run npm run test:browser.

## Check concurrent reservations

With the app running against a separate loopback test database, run the checks from the repository root. For Docker Compose, set `DEPOT_TEST_URL` to `http://localhost:4186` before running the command so the test origin matches the service.

    node --test tests/booking.test.mjs

With Chromium and WebKit installed, set `DEPOT_LIVE_URL` to `http://127.0.0.1:4186` for the local full stack or `https://depot-live.artemislab.co.uk` after that deployment. Run `node tests/live-booking.mjs` from `web`. The smoke check races two tabs, checks the conflict and the one saved booking after reload, then cancels the test booking. It uses a new browser workspace for each viewport.

## Render deployment

1. Use a Render Docker web service on the Free plan and a separate database in a Neon Free project. Confirm free usage is available before creating either resource.
2. In Render, add a Secret File named `ConnectionStrings__Depot` with the private Npgsql connection string in key-value format and `SSL Mode=VerifyFull`. The service loads it from `/etc/secrets` when the environment setting is absent.
3. Set `ASPNETCORE_HTTP_PORTS=10000`, `SecureCookies=true` and `SiteOrigin` to the exact public HTTPS origin, without a trailing slash. Set the health check path to `/api/health`.
4. Verify the service and booking actions before changing the public hostname. The browser demo can stay available while the database-backed service is being set up.

Free services can sleep between visits. Workspace cookies distinguish demo browsers, so use fictional load references. [Render Free plan](https://render.com/docs/free) · [Render secret files](https://render.com/docs/docker-secrets)

After verifying Render, the optional `wrangler.live.jsonc` serves `api/wwwroot` at `depot-live.artemislab.co.uk`. Build with `npm run build --prefix web`, set Render’s `SiteOrigin` to `https://depot-live.artemislab.co.uk` and pass the verified Render HTTPS origin through Wrangler’s `--var API_ORIGIN:<origin>`. This config only proxies Depot API routes. [Wrangler deploy options](https://developers.cloudflare.com/workers/wrangler/commands/workers/#deploy)
