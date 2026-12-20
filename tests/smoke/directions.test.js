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

	// The route bar: what can be done with a route, on a phone-sized screen where the panel stays closed
	const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
	await page.evaluate(`document.activeElement.blur(); ${view}.clearMap()`);
	/* switching to a touch screen reloads the page */
	await page.setViewport({width: 360, height: 640, deviceScaleFactor: 2, isMobile: true, hasTouch: true});
	await sleep(500);
	await waitFor(page, `typeof enyo != "undefined" && typeof mapEngine != "undefined" && mapEngine && ${view} && ${view}.directRequest && ${view}.$.routeBar.hasNode()`);
	await sleep(1500);
	const bar = `(function(v){
		var box = function(c){ var n = c.showing && c.hasNode(); if (!n) return null; var b = n.getBoundingClientRect(); return b.width ? {l: b.left, t: b.top, r: b.right, b: b.bottom} : null; };
		var over = function(a, b){ return !!(a && b && a.l < b.r - 1 && b.l < a.r - 1 && a.t < b.b - 1 && b.t < a.b - 1); };
		var buttons = ['routeStartButton', 'routeStepsButton', 'routeAddStopButton', 'routeEndButton'].map(function(k){ var n = v.$[k].hasNode(); return {text: v.$[k].getContent(), box: box(v.$[k]), cut: !!n && n.scrollWidth > n.clientWidth + 1}; });
		var zoom = box(v.$.mapZoomButtons), sign = v.$.directPopup.showing ? box(v.$.directPopoupBordered) : null;
		return {
			showing: !!v.$.routeBar.showing && !!box(v.$.routeBar), texts: buttons.map(function(b){ return b.text; }),
			inside: buttons.every(function(b){ return b.box && b.box.l >= 0 && b.box.r <= window.innerWidth + 1; }),
			cut: buttons.some(function(b){ return b.cut; }), underZoom: buttons.some(function(b){ return over(b.box, zoom); }),
			sign: !!sign, signInside: !!sign && sign.l >= 0 && sign.r <= window.innerWidth + 1, signOverBar: over(sign, box(v.$.routeBar)),
			guiding: Guidance.active, stops: v.directRequest.waypoints.length, routed: !!v.directResponse,
			placeholder: v.$.searchLocation.getPlaceholder(), searchBox: !!v.$.searchBox.showing, panelOpen: v.$.pullout.isAtMin()
		};
	})(${view})`;
	let b = await page.evaluate(bar);
	check('no route bar without a route', !b.showing && !b.routed, b);
	await page.evaluate(`(function(v){ v.directRequest.origin = mapEngine.latLng(52.0894, 5.1100); v.$.directionStart.setValue('Utrecht'); v.$.directionStart.typed = false; v.directRequest.destination = mapEngine.latLng(52.1561, 5.3878); v.$.directionEnd.setValue('Amersfoort'); v.$.directionEnd.typed = false; v.$.getDirectButton.setDisabled(false); v.calcRoute(); })(${view})`);
	await waitFor(page, `${view}.directResponse && mapEngine.routeLayer`);
	await sleep(1000);
	b = await page.evaluate(bar);
	check('a route shows the route bar with Start, Steps, + Stop and End', b.showing && b.texts.join('|') == 'Start|Steps|+ Stop|End', b);
	check('its buttons are whole, on the screen and clear of the zoom buttons', b.inside && !b.cut && !b.underZoom, b);
	check('the directions panel stays closed on a phone', !b.panelOpen, b);
	if (out) await page.screenshot({path: out + '/directions-3-route-bar.png'});

	await page.evaluate(`${view}.$.routeStartButton.bubble('ontap')`);
	await sleep(800);
	b = await page.evaluate(bar);
	check('Start begins the guidance and becomes Stop', b.guiding && b.texts[0] == 'Stop', b);
	check('the next step is shown, on the screen and below the bar', b.sign && b.signInside && !b.signOverBar, b);
	if (out) await page.screenshot({path: out + '/directions-4-guiding.png'});

	await page.evaluate(`${view}.$.routeStepsButton.bubble('ontap')`);
	await waitFor(page, `${view}.$.pullout.isAtMin()`, 5000);
	await sleep(500);
	b = await page.evaluate(bar);
	check('Steps opens the turn list and the step sign makes way for it', b.panelOpen && !b.sign && b.guiding, b);
	await page.evaluate(`${view}.$.pullout.closePullout()`);
	await waitFor(page, `!${view}.$.pullout.isAtMin() && ${view}.$.directPopup.showing`, 5000);
	b = await page.evaluate(bar);
	check('closing the list brings the step sign back', !b.panelOpen && b.sign, b);

	await page.evaluate(`${view}.$.routeAddStopButton.bubble('ontap')`);
	await sleep(500);
	b = await page.evaluate(bar);
	check('+ Stop turns the search field into the stop search', b.searchBox && b.placeholder == 'Search for a stop' && b.texts[2] == 'Cancel' && b.showing, b);
	await page.evaluate(`${view}.$.routeAddStopButton.bubble('ontap')`);
	await sleep(500);
	b = await page.evaluate(bar);
	check('Cancel gives the search field back and keeps the route', !b.searchBox && b.placeholder != 'Search for a stop' && b.texts[2] == '+ Stop' && b.stops == 0 && b.routed, b);
	await page.evaluate(`(function(v){ v.$.routeAddStopButton.bubble('ontap'); v.__before = v.directResponse; v.SelectedAutocomplete([{name: 'Soest', geometry: {location: mapEngine.latLng(52.1740, 5.2910)}}]); })(${view})`);
	check('a place searched for becomes a stop and the route is planned again', await waitFor(page, `${view}.directResponse && ${view}.directResponse !== ${view}.__before`), await page.evaluate(bar));
	await sleep(800);
	b = await page.evaluate(bar);
	check('the stop is in the request, the guidance goes on along the new route', b.stops == 1 && b.guiding && b.texts[2] == '+ Stop' && b.showing && b.placeholder != 'Search for a stop', b);

	await page.evaluate(`${view}.$.routeStartButton.bubble('ontap')`);
	await sleep(500);
	b = await page.evaluate(bar);
	check('Stop ends the guidance, hides the step sign and keeps the route', !b.guiding && !b.sign && b.texts[0] == 'Start' && b.routed && b.showing, b);
	await page.evaluate(`${view}.$.routeStartButton.bubble('ontap')`);
	await sleep(300);
	await page.evaluate(`${view}.$.routeEndButton.bubble('ontap')`);
	await sleep(500);
	b = await page.evaluate(bar);
	check('End stops the guidance and removes the route, its stops and the bar', !b.guiding && !b.sign && !b.routed && b.stops == 0 && !b.showing && b.texts[0] == 'Start', b);

	check('no script errors', errors.length === 0, errors);

	if (out) fs.writeFileSync(out + '/directions-results.json', JSON.stringify(results, null, 1));
	const failed = results.filter((r) => !r.ok).length;
	console.log(`\n${results.length - failed}/${results.length} passed`);
	await browser.close();
	process.exit(failed ? 1 : 0);
})().catch(async (e) => { console.error('FATAL', e); process.exit(2); });
