/*
 * Map rotation without a browser: the arithmetic of MapRotation, the
 * two-finger gesture, which engine can rotate, and the screen positions of
 * the Google engine on a turned map (with a stand-in for google.maps).
 * The Leaflet side needs a DOM and is checked by tests/smoke/rotation.test.js.
 * Run with: node --test tests/unit
 */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const root = path.join(__dirname, '..', '..');

function load(prefs) {
	const context = {
		Prefs: Object.assign({engine: 'osm', mapType: 'OSM', lengthUnits: 'metric', lang: 'en'}, prefs || {}),
		$L: (s) => s,
		N_: (s) => s,
		$LF: (s) => s,
		enyo: {mixin: (a, b) => Object.assign(a, b), log: () => {}, error: () => {}},
		window: {devicePixelRatio: 1},
		console: console,
		Date: Date,
		setInterval: setInterval,
		clearInterval: clearInterval
	};
	vm.createContext(context);
	for (const file of ['source/engines/MapEngine.js', 'source/engines/MapRotation.js', 'source/engines/OsmEngine.js', 'source/engines/GoogleEngine.js']) {
		let source = fs.readFileSync(path.join(root, file), 'utf8');
		source = source.split('"PLACEHOLDER_GOOGLE_MAPS_API_KEY"').join('"test-key_123"');
		vm.runInContext(source, context, {filename: file});
	}
	return context;
}

const near = (a, b, eps, message) => assert.ok(Math.abs(a - b) <= (eps || 1e-9), (message || '') + ' ' + a + ' != ' + b);

test('bearings are kept in [0, 360) and read signed in (-180, 180]', () => {
	const {MapRotation: R} = load();
	assert.deepStrictEqual([0, 90, 360, 370, -10, -360, 720.5, NaN, Infinity].map((d) => R.normalize(d)), [0, 90, 0, 10, 350, 0, 0.5, 0, 0]);
	assert.deepStrictEqual([0, 180, 181, 350, -90, 540].map((d) => R.signed(d)), [0, 180, -179, -10, -90, 180]);
	assert.ok(Object.is(R.normalize(-0), 0), 'no -0');
});

test('a turned map: north of the center shows to the left with east up, and back', () => {
	const {MapRotation: R} = load();
	const center = {x: 200, y: 300};
	/* bearing 90: east is up, so north is to the left */
	const north = R.toScreen({x: 200, y: 200}, center, 90);
	near(north.x, 100);
	near(north.y, 300);
	/* bearing 180: south is up, north down */
	const down = R.toScreen({x: 200, y: 200}, center, 180);
	near(down.x, 200);
	near(down.y, 400);
	for (const bearing of [0, 33, 90, 211.5, 359]) {
		for (const p of [{x: 0, y: 0}, {x: 450, y: 810}, {x: 17, y: 600}]) {
			const back = R.fromScreen(R.toScreen(p, center, bearing), center, bearing);
			near(back.x, p.x, 1e-9, 'x at ' + bearing);
			near(back.y, p.y, 1e-9, 'y at ' + bearing);
		}
	}
});

test('the box that holds a turned screen', () => {
	const {MapRotation: R} = load();
	const at0 = R.coveringSize(400, 800, 0);
	near(at0.x, 400);
	near(at0.y, 800);
	const at90 = R.coveringSize(400, 800, 90);
	near(at90.x, 800);
	near(at90.y, 400);
	const at45 = R.coveringSize(400, 800, 45);
	near(at45.x, 1200 / Math.SQRT2);
	near(at45.y, 1200 / Math.SQRT2);
	/* never more than the diagonal */
	for (let b = 0; b < 360; b += 7) {
		const s = R.coveringSize(400, 800, b);
		assert.ok(s.x <= Math.hypot(400, 800) + 1e-9 && s.y <= Math.hypot(400, 800) + 1e-9, String(b));
	}
});

function twoFingers(angleDegrees, radius) {
	const r = radius || 100;
	const a = angleDegrees * Math.PI / 180;
	return [{clientX: 200 - r * Math.cos(a), clientY: 400 - r * Math.sin(a)}, {clientX: 200 + r * Math.cos(a), clientY: 400 + r * Math.sin(a)}];
}

test('two fingers: a small turn is a pinch, a larger one rotates without a jump', () => {
	const {MapRotation: R} = load();
	let bearing = 30;
	const turns = [];
	const ends = [];
	const g = new R.Gesture(() => bearing, (b) => { bearing = b; turns.push(b); }, (b) => ends.push(b));
	g.touches(twoFingers(0));
	g.touches(twoFingers(10));
	assert.deepStrictEqual(turns, [], 'below the threshold');
	g.touches(twoFingers(20));
	assert.deepStrictEqual(turns, [], 'passing the threshold starts from there');
	/* fingers turn clockwise on the screen: the content too, the bearing goes down */
	g.touches(twoFingers(50));
	near(bearing, 0, 1e-9);
	g.touches(twoFingers(80));
	near(bearing, 330, 1e-9);
	g.touches([twoFingers(80)[0]]);
	assert.deepStrictEqual(ends, [330]);
	assert.ok(!g.active);
});

test('two fingers: a pinch that never turns far enough ends without rotating', () => {
	const {MapRotation: R} = load();
	const calls = [];
	const g = new R.Gesture(() => 0, (b) => calls.push(['turn', b]), (b) => calls.push(['end', b]));
	g.touches(twoFingers(0, 50));
	g.touches(twoFingers(12, 150));
	g.touches(twoFingers(-12, 200));
	g.end();
	assert.deepStrictEqual(calls, []);
});

test('two fingers: the turn wraps across the +-180 degree line', () => {
	const {MapRotation: R} = load();
	let bearing = 0;
	const g = new R.Gesture(() => bearing, (b) => { bearing = b; });
	/* turning starts at 170, then the angle of the fingers crosses from +180 to -180 */
	g.touches(twoFingers(150));
	g.touches(twoFingers(170));
	g.touches(twoFingers(190));
	near(bearing, 340, 1e-9);
	g.touches(twoFingers(160));
	near(bearing, 10, 1e-9);
	g.end();
	/* a 10 degree turn across the line is still below the threshold, 20 only reaches it */
	const calls = [];
	const h = new R.Gesture(() => 0, (b) => calls.push(b));
	h.touches(twoFingers(175));
	h.touches(twoFingers(185));
	h.touches(twoFingers(195));
	assert.deepStrictEqual(calls, []);
});

test('a turn ending close to north up snaps to it', () => {
	const {MapRotation: R} = load();
	assert.strictEqual(R.settle(4), 0);
	assert.strictEqual(R.settle(356.5), 0);
	assert.strictEqual(R.settle(-3), 0);
	assert.strictEqual(R.settle(8), 8);
	assert.strictEqual(R.settle(352), 352);
});

test('OSM can rotate; Google only with a usable Map ID', () => {
	assert.ok(load().MapEngines.create('osm').canRotate());
	assert.ok(!load().MapEngines.create('google').canRotate(), 'no Map ID');
	for (const id of ['', 'two words', 'a"b', 42]) {
		assert.ok(!load({googleMapId: id}).MapEngines.create('google').canRotate(), JSON.stringify(id));
	}
	const c = load({googleMapId: '8e0a97af9386fef'});
	const google = c.MapEngines.create('google');
	assert.ok(google.canRotate());
	/* a Map ID changed later applies on the next start, as the map is made with the first */
	c.Prefs.googleMapId = '';
	assert.ok(google.canRotate());
	assert.strictEqual(google.getBearing(), 0, 'no map yet');
});

test('an engine that cannot rotate stays north up', () => {
	const c = load();
	const base = new c.MapEngines.Base();
	assert.ok(!base.canRotate());
	base.setBearing(90);
	assert.strictEqual(base.getBearing(), 0);
});

/* the parts of google.maps the screen positions use: Web Mercator on a 256 unit world */
function fakeGoogle(context, heading, center, zoom) {
	const LatLng = function (lat, lng) { this._lat = lat; this._lng = lng; };
	LatLng.prototype = {lat() { return this._lat; }, lng() { return this._lng; }};
	const Point = function (x, y) { this.x = x; this.y = y; };
	const projection = {
		fromLatLngToPoint(ll) {
			const s = Math.sin(ll.lat() * Math.PI / 180);
			return new Point(128 + ll.lng() * 256 / 360, 128 - Math.log((1 + s) / (1 - s)) * 256 / (4 * Math.PI));
		},
		fromPointToLatLng(p) {
			let lng = (p.x - 128) * 360 / 256;
			lng = ((lng + 180) % 360 + 360) % 360 - 180;
			const lat = Math.atan(Math.sinh((128 - p.y) * 2 * Math.PI / 256)) * 180 / Math.PI;
			return new LatLng(lat, lng);
		}
	};
	context.google = {maps: {LatLng, Point}};
	return {
		LatLng,
		map: {
			getZoom: () => zoom,
			getCenter: () => center,
			getProjection: () => projection,
			getHeading: () => heading,
			getDiv: () => ({offsetWidth: 400, offsetHeight: 600})
		}
	};
}

test('Google: screen positions on a turned vector map', () => {
	const c = load({googleMapId: 'abc123'});
	const google = c.MapEngines.create('google');
	const center = {lat: () => 52.37, lng: () => 4.89};
	const fake = fakeGoogle(c, 90, center, 14);
	google.map = fake.map;
	const mid = google.latLngToContainerPoint(center);
	assert.deepStrictEqual([mid.x, mid.y], [200, 300]);
	/* east up: a place north of the center is to its left, at the same height */
	const north = google.latLngToContainerPoint(new fake.LatLng(52.38, 4.89));
	assert.ok(north.x < 200 - 50, JSON.stringify(north));
	near(north.y, 300, 1);
	/* and back, within the pixel the positions are rounded to */
	for (const p of [{x: 0, y: 0}, {x: 399, y: 599}, {x: 100, y: 450}]) {
		const ll = google.containerPointToLatLng(p);
		const back = google.latLngToContainerPoint(ll);
		near(back.x, p.x, 1, 'x');
		near(back.y, p.y, 1, 'y');
	}
});

test('Google: without a Map ID the heading is ignored, as before', () => {
	const c = load();
	const google = c.MapEngines.create('google');
	const center = {lat: () => 0, lng: () => 179.99};
	const fake = fakeGoogle(c, 90, center, 10);
	google.map = fake.map;
	assert.strictEqual(google.getBearing(), 0);
	const north = google.latLngToContainerPoint(new fake.LatLng(0.1, 179.99));
	assert.strictEqual(north.x, 200);
	assert.ok(north.y < 300);
	/* across the date line the nearer way round, both ways */
	const east = google.latLngToContainerPoint(new fake.LatLng(0, -179.99));
	assert.ok(east.x > 200 && east.x < 230, JSON.stringify(east));
	google.map = fakeGoogle(c, 0, {lat: () => 0, lng: () => -179.99}, 10).map;
	const west = google.latLngToContainerPoint(new fake.LatLng(0, 179.99));
	assert.ok(west.x < 200 && west.x > 170, JSON.stringify(west));
});
