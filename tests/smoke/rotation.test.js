/*
 * Rotation smoke test for the OpenStreetMap engine (Leaflet with
 * source/engines/MapRotation.js). Positions are checked against what the
 * browser actually draws (the marker icon's box, the tiles under the screen
 * corners), not against MapRotation's own arithmetic. Tile requests are
 * answered locally and every other request off the page's host is refused,
 * so nothing goes to the OpenStreetMap servers.
 * usage: node tests/smoke/rotation.test.js <url of index.html> [screenshot dir]
 */
const puppeteer = require('puppeteer-core');
const fs = require('fs');

function findChromium() {
	const candidates = [process.env.CHROME_BIN, '/snap/bin/chromium', '/usr/bin/chromium', '/usr/bin/chromium-browser', '/usr/bin/google-chrome'];
	for (const c of candidates) {
		if (c && fs.existsSync(c)) return c;
	}
	throw new Error('No Chromium found, set CHROME_BIN');
}

const base = process.argv[2] || 'http://127.0.0.1:8282/index.html';
const shots = process.argv[3];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let failed = 0;
function check(name, ok, detail) {
	if (!ok) failed++;
	console.log((ok ? 'PASS ' : 'FAIL ') + name + (detail !== undefined ? ' :: ' + JSON.stringify(detail) : ''));
}
/* a 256x256 grey PNG, so tiles have their size and can be hit */
const TILE = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAAAAAA6fptVAAAACklEQVR4nGO4BwAA2ADX3K8ZlwAAAABJRU5ErkJggg==', 'base64');
const near = (a, b, eps) => Math.abs(a - b) <= eps;
const W = 450;
const H = 810;
const TOOLBAR = 0;

(async () => {
	const browser = await puppeteer.launch({executablePath: findChromium(), headless: true, args: ['--no-sandbox', '--window-size=' + W + ',' + H, '--touch-events=enabled']});
	try {
		const page = await browser.newPage();
		await page.setViewport({width: W, height: H, hasTouch: true, isMobile: true});
		const host = new URL(base).host;
		const refused = [];
		await page.setRequestInterception(true);
		page.on('request', (request) => {
			const url = new URL(request.url());
			if (url.host == host || url.protocol == 'data:') return request.continue();
			if (/\/\d+\/\d+\/\d+\.png$/.test(url.pathname)) {
				return request.respond({status: 200, contentType: 'image/png', headers: {'Access-Control-Allow-Origin': '*'}, body: TILE});
			}
			refused.push(url.host);
			request.abort();
		});
		page.on('pageerror', (e) => check('no page error', false, String(e)));
		const start = async () => {
			await page.goto(base, {waitUntil: 'load'});
			await page.waitForFunction('window.mapEngine && mapEngine.map && mapEngine.rotation', {timeout: 30000});
			await sleep(800);
		};
		await start();
		const mainView = `(function(){ for (var k in enyo.$) { if (enyo.$[k].kindName == "Maps.MainView") return enyo.$[k]; } })()`;
		const cdp = await page.target().createCDPSession();
		const touch = (type, points) => cdp.send('Input.dispatchTouchEvent', {type, touchPoints: points.map(([x, y], id) => ({x, y, id}))});
		const ev = (expr) => page.evaluate(expr);
		const bearing = () => ev('mapEngine.getBearing()');
		const shot = async (name) => { if (shots) await page.screenshot({path: shots + '/' + name}); };

		/* a known place, with a pin whose box the browser draws */
		const rect = await ev(`(function(){ var r = mapEngine.map.getContainer().getBoundingClientRect(); return {left: r.left, top: r.top, width: r.width, height: r.height}; })()`);
		const cx = rect.left + rect.width / 2;
		const cy = rect.top + rect.height / 2;
		await ev(`mapEngine.setCenter(mapEngine.latLng(52.3731, 4.8922)); mapEngine.map.setZoom(15, {animate: false});`);
		await ev(`window.pin = mapEngine.addMarker({position: mapEngine.latLng(52.3760, 4.8960), iconUrl: "assets/flagA.png", size: 40, anchor: "bottom", onClick: function(){ window.pinTapped = (window.pinTapped || 0) + 1; }})`);
		/* the pin's anchor (bottom middle) on the screen as drawn, and as the engine says */
		const pinDrawn = () => ev(`(function(){ var r = pin.handle._icon.getBoundingClientRect(); return {x: r.left + r.width / 2, y: r.bottom, w: r.width, h: r.height}; })()`);
		const pinSaid = () => ev(`(function(){ var r = mapEngine.map.getContainer().getBoundingClientRect(); var p = mapEngine.latLngToContainerPoint(pin.getPosition()); return {x: p.x + r.left, y: p.y + r.top}; })()`);

		check('rotation: north up at start, no north button', await bearing() === 0 && !(await ev(`${mainView}.$.mapNorth.showing`)));

		await ev('mapEngine.setBearing(45)');
		await sleep(400);
		let drawn = await pinDrawn();
		let said = await pinSaid();
		check('rotation: the pane is turned', /rotate\(-45deg\)/.test(await ev('mapEngine.rotation.pane.style.transform')));
		check('rotation: the north button shows, its needle turned to north', await ev(`${mainView}.$.mapNorth.showing && /rotate\\(-45deg\\)/.test(${mainView}.$.mapNorthNeedle.hasNode().style.cssText)`),
			await ev(`${mainView}.$.mapNorthNeedle.hasNode().style.cssText`));
		check('rotation: pins stay upright (box 40x40, not 57x57)', near(drawn.w, 40, 1) && near(drawn.h, 40, 1), drawn);
		check('rotation: the engine puts the pin where it is drawn', near(drawn.x, said.x, 2) && near(drawn.y, said.y, 2), {drawn, said});
		/* east up at 90: the pin, north-east of the center, is up and to the left of it */
		await ev('mapEngine.setBearing(90)');
		await sleep(200);
		drawn = await pinDrawn();
		check('rotation: at 90 degrees east is up', drawn.y < cy - 50 && drawn.x < cx - 50, {drawn, cx, cy});
		said = await pinSaid();
		check('rotation: the engine still agrees with the drawing at 90', near(drawn.x, said.x, 2) && near(drawn.y, said.y, 2), {drawn, said});

		await ev('mapEngine.setBearing(30)');
		await sleep(600);
		const corners = [[2, 2], [W - 3, 2], [2, H - 3], [W - 3, H - 3], [W / 2, 2], [2, H / 2]];
		/* Leaflet keeps tiles out of hit testing; let them in to see which are drawn under each point */
		await page.addStyleTag({content: '.leaflet-tile-container, .leaflet-tile { pointer-events: auto !important; }'});
		const uncovered = await ev(`(function(){ var out = []; ${JSON.stringify(corners)}.forEach(function(c){ var hit = document.elementsFromPoint(c[0], c[1]).some(function(e){ return e.classList && e.classList.contains("leaflet-tile"); }); if (!hit) out.push(c); }); return out; })()`);
		check('rotation: tiles cover every corner of the turned screen', uncovered.length === 0, uncovered);
		const viewport = await ev(`(function(){ var v = mapEngine.getViewport(); var r = mapEngine.map.getContainer().getBoundingClientRect(); return [[0,0],[r.width,0],[0,r.height],[r.width,r.height]].every(function(c){ var ll = mapEngine.containerPointToLatLng({x: c[0], y: c[1]}); return ll.lat() >= v.south - 1e-9 && ll.lat() <= v.north + 1e-9 && ll.lng() >= v.west - 1e-9 && ll.lng() <= v.east + 1e-9; }); })()`);
		check('rotation: the viewport holds all four corners', viewport);
		await shot('rotation-30.png');

		/* one finger drags the map along the finger, also turned */
		let before = await pinDrawn();
		await touch('touchStart', [[150, 500]]);
		for (let i = 1; i <= 10; i++) {
			await touch('touchMove', [[150 + i * 10, 500 - i * 6]]);
			await sleep(30);
		}
		await sleep(250);
		await touch('touchEnd', []);
		await sleep(400);
		let after = await pinDrawn();
		check('rotation: a drag moves the map with the finger', near(after.x - before.x, 100, 3) && near(after.y - before.y, -60, 3), {dx: after.x - before.x, dy: after.y - before.y});
		check('rotation: still 30 degrees after the drag', near(await bearing(), 30, 1e-6), await bearing());

		/* panBy is a screen offset */
		before = await pinDrawn();
		await ev('mapEngine.map.once("moveend", function(){ window.panned = true; }); mapEngine.panBy(40, -20);');
		await page.waitForFunction('window.panned', {timeout: 5000});
		after = await pinDrawn();
		check('rotation: panBy moves the content the other way on the screen', near(after.x - before.x, -40, 2) && near(after.y - before.y, 20, 2), {dx: after.x - before.x, dy: after.y - before.y});

		/* a tap on the pin reaches it */
		const tapAt = await pinDrawn();
		await page.touchscreen.tap(tapAt.x, tapAt.y - 20);
		await sleep(400);
		check('rotation: a tap on a pin of the turned map reaches it', (await ev('window.pinTapped || 0')) >= 1);

		/* two fingers turning clockwise around a point off center */
		await ev(`${mainView}.$.markerPopup.hide(); ${mainView}.$.markerPopupMenu.hide();`);
		const from = await bearing();
		const mid = [200, 450];
		const fingers = (deg) => {
			const a = deg * Math.PI / 180;
			return [[mid[0] - 80 * Math.cos(a), mid[1] - 80 * Math.sin(a)], [mid[0] + 80 * Math.cos(a), mid[1] + 80 * Math.sin(a)]];
		};
		const under = await ev(`(function(){ var ll = mapEngine.containerPointToLatLng({x: ${mid[0] - rect.left}, y: ${mid[1] - rect.top}}); return [ll.lat(), ll.lng()]; })()`);
		await touch('touchStart', [fingers(0)[0]]);
		await touch('touchStart', fingers(0));
		for (let deg = 5; deg <= 75; deg += 5) {
			await touch('touchMove', fingers(deg));
			await sleep(40);
		}
		await sleep(300);
		await touch('touchEnd', []);
		await sleep(900);
		const turned = await bearing();
		const expected = (from - 60 + 360) % 360;
		check('rotation: twisting two fingers clockwise by 75 degrees turns the map by 60 (past the 15 degree threshold)', near(turned, expected, 3), {from, turned, expected});
		const stays = await ev(`(function(){ var p = mapEngine.latLngToContainerPoint(mapEngine.latLng(${under[0]}, ${under[1]})); return {x: p.x + ${rect.left}, y: p.y + ${rect.top}}; })()`);
		check('rotation: the place between the fingers stays under them', near(stays.x, mid[0], 6) && near(stays.y, mid[1], 6), {stays, mid});
		drawn = await pinDrawn();
		said = await pinSaid();
		check('rotation: after the twist the engine still agrees with the drawing', near(drawn.x, said.x, 2) && near(drawn.y, said.y, 2), {drawn, said});
		await shot('rotation-twisted.png');

		/* fitting places on a turned map keeps them on the screen */
		await ev(`mapEngine.setBearing(45); window.fitted = false; mapEngine.map.once("moveend", function(){ window.fitted = true; }); mapEngine.fitLatLngs([mapEngine.latLng(52.30, 4.75), mapEngine.latLng(52.45, 5.05)]);`);
		await page.waitForFunction('window.fitted', {timeout: 5000});
		await sleep(400);
		const fit = await ev(`(function(){ var r = mapEngine.map.getContainer().getBoundingClientRect(); return [mapEngine.latLng(52.30, 4.75), mapEngine.latLng(52.45, 5.05), mapEngine.latLng(52.30, 5.05), mapEngine.latLng(52.45, 4.75)].map(function(ll){ var p = mapEngine.latLngToContainerPoint(ll); return [p.x, p.y, p.x >= 0 && p.y >= 0 && p.x <= r.width && p.y <= r.height]; }); })()`);
		check('rotation: fitting a box shows all its corners on the turned screen', fit.every((p) => p[2]), fit);
		/* an animated zoom on the turned map, as the zoom buttons do */
		await ev(`window.zoomed = false; mapEngine.map.once("zoomend", function(){ window.zoomed = true; }); mapEngine.setZoom(mapEngine.getZoom() + 1);`);
		await page.waitForFunction('window.zoomed', {timeout: 5000});
		await sleep(400);
		drawn = await pinDrawn();
		said = await pinSaid();
		check('rotation: after a zoom the engine still agrees with the drawing', near(drawn.x, said.x, 2) && near(drawn.y, said.y, 2) && near(drawn.w, 40, 1), {drawn, said});

		/* the north button turns it back */
		await page.evaluate(`${mainView}.$.mapNorth.hasNode().scrollIntoView()`);
		const north = await ev(`(function(){ var r = ${mainView}.$.mapNorth.hasNode().getBoundingClientRect(); return {x: r.left + r.width / 2, y: r.top + r.height / 2}; })()`);
		await page.touchscreen.tap(north.x, north.y);
		await sleep(700);
		check('rotation: the north button turns the map north up and hides', await bearing() === 0 && !(await ev(`${mainView}.$.mapNorth.showing`)) && (await ev('mapEngine.rotation.pane.style.transform')) === '',
			{bearing: await bearing(), showing: await ev(`${mainView}.$.mapNorth.showing`)});

		/* a pinch without a turn does not rotate */
		await touch('touchStart', [[150, 450]]);
		await touch('touchStart', [[150, 450], [250, 450]]);
		for (let i = 1; i <= 10; i++) {
			await touch('touchMove', [[150 - i * 5, 450 + i], [250 + i * 5, 450 - i]]);
			await sleep(40);
		}
		await touch('touchEnd', []);
		await sleep(800);
		check('rotation: a pinch does not rotate', await bearing() === 0, await bearing());

		/* with the setting off, two fingers do not rotate */
		await ev(`${mainView}.$.pullout.$.rotateGesture.$.input.setValue(false); ${mainView}.$.pullout.rotateGestureChange(${mainView}.$.pullout.$.rotateGesture);`);
		await touch('touchStart', [fingers(0)[0]]);
		await touch('touchStart', fingers(0));
		for (let deg = 5; deg <= 60; deg += 5) {
			await touch('touchMove', fingers(deg));
			await sleep(30);
		}
		await touch('touchEnd', []);
		await sleep(800);
		check('rotation: with the setting off a twist does not rotate', await bearing() === 0 && (await ev('Prefs.rotateGesture')) === false, await bearing());
		await ev(`${mainView}.$.pullout.$.rotateGesture.$.input.setValue(true); ${mainView}.$.pullout.rotateGestureChange(${mainView}.$.pullout.$.rotateGesture);`);
		check('rotation: the setting is shown for the OpenStreetMap engine', await ev(`${mainView}.$.pullout.$.rotateGesture.showing && !${mainView}.$.pullout.$.googleMapIdRow.showing`));

		/* the bearing is kept for the next start */
		await ev(`mapEngine.setBearing(120); ${mainView}.cleanup();`);
		await start();
		check('rotation: the bearing is kept over a restart', near(await bearing(), 120, 1e-6) && (await ev(`${mainView}.$.mapNorth.showing`)), await bearing());
		await ev(`mapEngine.setBearing(0); ${mainView}.cleanup();`);

		check('rotation: no request left the page except tiles', refused.length === 0, Array.from(new Set(refused)));
	} finally {
		await browser.close();
	}
	process.exit(failed ? 1 : 0);
})().catch((e) => { console.error('FATAL', e); process.exit(2); });
