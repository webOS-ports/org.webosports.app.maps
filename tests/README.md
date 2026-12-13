# Tests

## Unit tests

Engine logic without browser or network: the `MapEngines` helpers, OSRM
response → directions conversion (instructions, maneuver icons), Nominatim
result → place conversion, engine capabilities and map types.

`offline.test.js` covers offline areas with mocked tile server, Cache Storage
and localStorage: tile arithmetic, the OpenFreeMap limits (3000 tiles, 50 MB,
4 parallel requests), retries, cancelling, deleting, the search index and its
ranking, the raster fallback and the drawing rules. Vector tiles are built by
`mvt.js` and decoded by the bundled protomaps-leaflet.

    npm run test:unit

Needs only Node.js 18 or newer (`node --test`).

`rotation.test.js` covers the rotation arithmetic, the two-finger gesture
(threshold, no jump, wrapping, snapping to north) and the Google engine's
screen positions on a rotated vector map, with a stand-in for google.maps.

## Browser smoke test

`tests/smoke/rotation.test.js` rotates the OpenStreetMap engine's map and
checks it against what Chromium draws: pins stay upright and where the engine
says they are, tiles cover the corners of the rotated screen, a drag, a pan, a
tap, a zoom and fitting a box work on the rotated map, two fingers turned
rotate it around the point between them while a pinch does not, the north
button and the setting work, and the bearing is kept over a restart. Tile
requests are answered locally; it makes no requests to outside servers.

`tests/smoke/app.test.js` drives the real app with puppeteer-core and talks to
the live services (OpenStreetMap tiles, Nominatim, OSRM, Open-Meteo, Google).
It checks start-up, search, marker popups, place details with elevation,
long press to drop a pin, drag to pan, routing per travel mode, direction
steps, clearing, map types and overlays, and switching engines in both
directions through the preference (which reloads the app).

    npm install
    GOOGLE_MAPS_API_KEY=<key> npm run test:smoke   # builds, serves deploy/ and runs headless Chromium
    tests/smoke/run.sh /path/to/screenshots  # same, with screenshots

Set `CHROME_BIN` if Chromium is not in one of the usual places. The Google
engine needs a Google Maps API key, which no repository holds: run.sh fills
`GOOGLE_MAPS_API_KEY` into the built app as the LuneOS build does, and without
it the app offers only the open engine and the Google checks fail.

`debug.html` cannot be used for the engine switch: Enyo's debug loader fails
on any page reload (also on master), so the smoke test runs the built app.

### On LuneOS (device or VirtualBox)

Install the built app, launch it, forward the WebAppManager inspector port and
run the same test against the running app:

    tools/deploy.sh
    scp -P 5522 -r deploy/* root@localhost:/usr/palm/applications/org.webosports.app.maps/
    ssh -p 5522 root@localhost 'luna-send -n 1 luna://com.webos.service.applicationmanager/launch "{\"id\":\"org.webosports.app.maps\"}"'
    ssh -p 5522 -N -L 19998:127.0.0.1:9998 root@localhost &
    node tests/smoke/app.test.js "connect=http://127.0.0.1:19998#org.webosports.app.maps/index.html"

On LuneOS the position comes from `com.webos.service.location`, which DevTools
cannot emulate; the test uses whatever fix the device has and skips the
location checks when there is none.

Offline areas are checked against a mocked OpenFreeMap (puppeteer request
interception): refusing a too large area, the download, the list in
Settings, drawing the area and searching it with the network off, and
deleting it. Nothing is downloaded from the real OpenFreeMap.

The test makes a few dozen requests to the public OpenStreetMap services;
do not run it in a loop.
