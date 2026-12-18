/*
 * Browser smoke test for the directions fields of org.webosports.app.maps:
 * typed From and To texts, "My Location" before the first fix. Drives the
 * built app in headless Chromium against the live OpenStreetMap services.
 *
 * usage: node tests/smoke/directions.test.js <url> [screenshot dir]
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
const out = process.argv[3] || null;
const results = [];
function check(name, ok, detail) {
	results.push({name, ok: !!ok, detail});
	console.log((ok ? 'PASS ' : 'FAIL ') + name + (detail !== undefined ? ' :: ' + JSON.stringify(detail) : ''));
}
async function waitFor(page, fn, timeout = 30000) {
	try {
		await page.waitForFunction(fn, {timeout, polling: 200});
		return true;
	} catch (e) {
		return false;
	}
}

(async () => {
	const browser = await puppeteer.launch({
		executablePath: findChromium(),
		headless: true,
		args: ['--no-sandbox', '--window-size=800,600'],
		defaultViewport: {width: 800, height: 600}
	});
	const page = await browser.newPage();
	const errors = [];
	page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));

	/* a position source the test answers when it wants to: no fix until __fix() */
	await page.evaluateOnNewDocument(() => {
		const waiting = [];
		window.__fix = (latitude, longitude, age) => {
			const position = {coords: {latitude, longitude, accuracy: 20, altitude: null, altitudeAccuracy: null, heading: null, speed: null}, timestamp: Date.now() - (age || 0)};
			waiting.forEach((success) => success(position));
		};
		const fake = {
			getCurrentPosition: (success) => { waiting.push(success); },
			watchPosition: (success) => { waiting.push(success); return waiting.length; },
			clearWatch: () => {}
		};
		Object.defineProperty(navigator, 'geolocation', {get: () => fake});
	});

	const view = `(function(){ for (var k in enyo.$) { if (enyo.$[k].kindName == "Maps.MainView") return enyo.$[k]; } })()`;
	await page.goto(base, {waitUntil: 'load'});
	check('app initialised', await waitFor(page, `window.mapEngine && mapEngine.map && ${view} && !${view}.$.initPopUp.showing`));
	await page.evaluate('mapEngine.setCenter(mapEngine.latLng(52.0894, 5.1100)); mapEngine.setZoom(12);');
	check('no fix yet', await page.evaluate(`!${view}.myLocationMarker`));

	const type = async (name, text) => {
		const id = await page.evaluate(`${view}.$.${name}.hasNode().id`);
		/* the fields select their text on focus, a moment later: empty the field first */
		await page.focus('#' + id);
		await new Promise((r) => setTimeout(r, 300));
		await page.evaluate((nodeId) => { document.getElementById(nodeId).value = ''; }, id);
		await page.type('#' + id, text, {delay: 10});
	};
	const state = `(function(v){ return {
		start: v.$.directionStart.getValue(), end: v.$.directionEnd.getValue(),
		startTyped: !!v.$.directionStart.typed, endTyped: !!v.$.directionEnd.typed,
		origin: v.directRequest.origin ? [v.directRequest.origin.lat(), v.directRequest.origin.lng()] : null,
		destination: v.directRequest.destination ? [v.directRequest.destination.lat(), v.directRequest.destination.lng()] : null,
		pending: !!v.pendingCalcRoute, info: v.$.infoDialog.showing ? v.$.infoDialogContent ? v.$.infoDialogContent.content : true : false,
		status: v.$.statuspanel.content, routed: !!v.directResponse, directBox: v.$.directBox.showing
	}; })(${view})`;
	const near = (p, lat, lng) => p && Math.abs(p[0] - lat) < 0.02 && Math.abs(p[1] - lng) < 0.03;

	// A text typed in the search field and never looked up, then the directions button
	await type('searchLocation', 'Station Utrecht Centraal, Utrecht');
	await page.evaluate(`document.activeElement.blur(); ${view}.toggleSearchDirections(${view}.$.directionButton)`);
	let s = await page.evaluate(state);
	check('directions open on a typed search text without an error', errors.length === 0 && s.directBox, {errors, s});
	check('the typed text is the destination, still to be looked up', s.end == 'Station Utrecht Centraal, Utrecht' && s.endTyped && s.destination === null, s);
	check('From says My Location', s.start == 'My Location' && !s.startTyped && s.origin === null, s);

	// Go before the first fix: waits, no "Request is not complete"
	await page.evaluate(`${view}.calcRoute()`);
	s = await page.evaluate(state);
	check('Go before the first fix waits for the position', s.pending && !s.info && !s.routed && /Waiting for your position/.test(s.status), s);

	// The service's last position, two days old and a town away: shown, but the route still waits
	await page.evaluate('__fix(52.3443, 4.8913, 2 * 24 * 3600 * 1000)');
	await waitFor(page, `${view}.myLocationMarker`, 5000);
	await new Promise((r) => setTimeout(r, 1500));
	s = await page.evaluate(state);
	check('an old last position is shown but no route is planned from it', s.pending && !s.routed && /Last known location/.test(s.status), s);
	await page.evaluate(`${view}.calcRoute()`);
	s = await page.evaluate(state);
	check('Go still waits while the position is old', s.pending && !s.routed && !s.info, s);

	// The first fix: the destination is looked up and the route planned from the fix
	await page.evaluate('__fix(52.1561, 5.3878)');
	check('the route is planned when the first fix comes', await waitFor(page, `${view}.directResponse && mapEngine.routeLayer`), await page.evaluate(state));
	s = await page.evaluate(state);
	check('from the fix', near(s.origin, 52.1561, 5.3878) && !s.pending, s);
	check('to the place the typed text names', near(s.destination, 52.0894, 5.1100) && !s.endTyped, s);
	if (out) await page.screenshot({path: out + '/directions-1-first-fix.png'});

	// Both fields typed, no suggestion chosen
	await page.evaluate(`(function(v){ v.clearMap(); if (!v.$.directBox.showing) v.toggleSearchDirections(v.$.directionButton); })(${view})`);
	await type('directionStart', 'Station Amersfoort Centraal, Amersfoort');
	await type('directionEnd', 'Station Utrecht Centraal, Utrecht');
	await page.evaluate(`document.activeElement.blur()`);
	s = await page.evaluate(state);
	check('typing marks both fields and drops what the request held', s.startTyped && s.endTyped && s.origin === null && s.destination === null, s);
	await page.evaluate(`${view}.calcRoute()`);
	check('Go looks both texts up and plans the route', await waitFor(page, `${view}.directResponse && mapEngine.routeLayer`), await page.evaluate(state));
	s = await page.evaluate(state);
	check('from the typed From, not from the position', near(s.origin, 52.1531, 5.3740) && !s.startTyped, s);
	check('to the typed To', near(s.destination, 52.0894, 5.1100) && !s.endTyped, s);
	if (out) await page.screenshot({path: out + '/directions-2-typed.png'});

	// A text nothing answers to
	await page.evaluate(`(function(v){ v.clearMap(); if (!v.$.directBox.showing) v.toggleSearchDirections(v.$.directionButton); })(${view})`);
	await type('directionEnd', 'zzqxjv kwpfh 98123 nowhere');
	await page.evaluate(`document.activeElement.blur(); ${view}.calcRoute()`);
	check('a text with no result says so', await waitFor(page, `${view}.$.infoDialog.showing`, 20000), await page.evaluate(state));
	s = await page.evaluate(state);
	check('and plans nothing', !s.routed && s.destination === null, s);

	// Suggestions, picked with a finger
	await page.evaluate(`(function(v){ v.$.infoDialog.hide(); v.clearMap(); if (!v.$.directBox.showing) v.toggleSearchDirections(v.$.directionButton); })(${view})`);
	const endId = '#' + await page.evaluate(`${view}.$.directionEnd.hasNode().id`);
	const suggestion = `(function(){ var l = [].filter.call(document.querySelectorAll('.osm-suggestions'), function(x){ return x.style.display == 'block'; })[0]; if (!l) return null; var r = l.firstChild.getBoundingClientRect(); return {x: r.left + r.width / 2, y: r.top + r.height / 2, name: l.firstChild.firstChild.textContent}; })()`;
	const client = await page.createCDPSession();
	const picked = `(function(v){ var f = v.$.directionEnd; return {value: f.getValue(), typed: !!f.typed, place: f.place ? f.place.name : null, set: !!v.directRequest.destination, focused: document.activeElement == f.hasNode()}; })(${view})`;

	await type('directionEnd', 'Station Utrecht');
	await waitFor(page, suggestion, 15000);
	let first = await page.evaluate(suggestion);
	check('typing shows suggestions', first && first.name.length > 0, first);
	await page.touchscreen.tap(first.x, first.y);
	await new Promise((r) => setTimeout(r, 800));
	let p = await page.evaluate(picked);
	check('a tap on a suggestion fills in its whole name', p.value == first.name && p.value != 'Station Utrecht' && !p.typed && p.place == first.name && p.set, p);
	check('and leaves the field, so the keyboard goes', !p.focused, p);

	// a finger that takes the focus from the field as it comes down, and gets no click
	await type('directionEnd', 'Station Amersfoort');
	await waitFor(page, suggestion, 15000);
	first = await page.evaluate(suggestion);
	await client.send('Input.dispatchTouchEvent', {type: 'touchStart', touchPoints: [{x: first.x, y: first.y}]});
	await page.evaluate((id) => document.querySelector(id).blur(), endId);
	await client.send('Input.dispatchTouchEvent', {type: 'touchMove', touchPoints: [{x: first.x + 4, y: first.y + 3}]});
	await new Promise((r) => setTimeout(r, 120));
	await client.send('Input.dispatchTouchEvent', {type: 'touchEnd', touchPoints: []});
	await new Promise((r) => setTimeout(r, 800));
	p = await page.evaluate(picked);
	check('a touch that blurs the field still chooses', first && p.value == first.name && !p.typed && p.set, {first, p});

	// a keyboard still composing the typed word when the suggestion is tapped
	await page.evaluate(`${view}.clearMap(); if (!${view}.$.directBox.showing) ${view}.toggleSearchDirections(${view}.$.directionButton);`);
	await page.focus(endId);
	await new Promise((r) => setTimeout(r, 300));
	await page.evaluate((id) => { document.querySelector(id).value = ''; }, endId);
	await client.send('Input.imeSetComposition', {text: 'Station Utrecht', selectionStart: 15, selectionEnd: 15});
	await waitFor(page, suggestion, 15000);
	first = await page.evaluate(suggestion);
	check('a word being composed shows suggestions', !!first, first);
	if (first) {
		await page.touchscreen.tap(first.x, first.y);
		await new Promise((r) => setTimeout(r, 800));
		p = await page.evaluate(picked);
		check('the name replaces the composed word and the field is left', p.value == first.name && !p.typed && p.set && !p.focused, p);
	}

	// a slide over the list chooses nothing
	await type('directionEnd', 'Station Amersfoort');
	await waitFor(page, suggestion, 15000);
	first = await page.evaluate(suggestion);
	await client.send('Input.dispatchTouchEvent', {type: 'touchStart', touchPoints: [{x: first.x, y: first.y}]});
	await client.send('Input.dispatchTouchEvent', {type: 'touchMove', touchPoints: [{x: first.x + 60, y: first.y + 5}]});
	await client.send('Input.dispatchTouchEvent', {type: 'touchEnd', touchPoints: []});
	await new Promise((r) => setTimeout(r, 500));
	p = await page.evaluate(picked);
	check('a slide over the list chooses nothing', p.value == 'Station Amersfoort' && p.typed, p);

	check('no script errors', errors.length === 0, errors);

	if (out) fs.writeFileSync(out + '/directions-results.json', JSON.stringify(results, null, 1));
	const failed = results.filter((r) => !r.ok).length;
	console.log(`\n${results.length - failed}/${results.length} passed`);
	await browser.close();
	process.exit(failed ? 1 : 0);
})().catch(async (e) => { console.error('FATAL', e); process.exit(2); });
