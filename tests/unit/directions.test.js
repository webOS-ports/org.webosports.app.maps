/*
 * Unit tests for what Go does with a directions field (source/data/DirectionFields.js).
 * Run with: node --test tests/unit
 */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const root = path.join(__dirname, '..', '..');

function load() {
	const context = {};
	vm.createContext(context);
	vm.runInContext(fs.readFileSync(path.join(root, 'source/data/DirectionFields.js'), 'utf8'), context, {filename: 'DirectionFields.js'});
	return context.DirectionFields;
}

const HERE = 'My Location';
const somewhere = {lat: 52.09, lng: 5.11};

test('an empty From field is the current position, an empty To field is nothing to route to', () => {
	const fields = load();
	assert.equal(fields.need('', false, null, true, HERE), 'position');
	assert.equal(fields.need('   ', false, null, true, HERE), 'position');
	assert.equal(fields.need(undefined, false, null, true, HERE), 'position');
	assert.equal(fields.need('', false, null, false, HERE), 'empty');
	assert.equal(fields.need(null, true, null, false, HERE), 'empty');
});

test('a position set on the request with no text is used as it is, unless the field was emptied by typing', () => {
	const fields = load();
	assert.equal(fields.need('', false, somewhere, true, HERE), 'ready');
	assert.equal(fields.need('', false, somewhere, false, HERE), 'ready');
	assert.equal(fields.need('', true, somewhere, true, HERE), 'position');
	assert.equal(fields.need('', true, somewhere, false, HERE), 'empty');
});

test('"My Location" is the current position in either field, whatever the request still holds', () => {
	const fields = load();
	assert.equal(fields.need(HERE, false, null, true, HERE), 'position');
	assert.equal(fields.need(HERE, false, somewhere, true, HERE), 'position');
	assert.equal(fields.need(HERE, false, somewhere, false, HERE), 'position');
	assert.equal(fields.need('Mijn locatie', false, null, true, 'Mijn locatie'), 'position');
});

test('a typed text is looked up, also when the request holds the place from before the typing', () => {
	const fields = load();
	assert.equal(fields.need('Utrecht Centraal', true, null, false, HERE), 'search');
	assert.equal(fields.need('Utrecht Centraal', true, somewhere, false, HERE), 'search');
	assert.equal(fields.need('Utrecht Centraal', true, null, true, HERE), 'search');
});

test('a text set without a position is looked up, a chosen place is ready', () => {
	const fields = load();
	assert.equal(fields.need('Utrecht Centraal', false, null, false, HERE), 'search');
	assert.equal(fields.need('Utrecht Centraal', false, undefined, true, HERE), 'search');
	assert.equal(fields.need('Utrecht Centraal', false, somewhere, false, HERE), 'ready');
	assert.equal(fields.need(' Utrecht Centraal ', false, somewhere, true, HERE), 'ready');
});

test('a position from before this start is old, a new one or one without a time is not', () => {
	const fields = load();
	const now = 1797588603000;
	assert.equal(fields.fixIsOld(now - 2 * 24 * 3600 * 1000, now), true);
	assert.equal(fields.fixIsOld(now - fields.maxFixAge - 1, now), true);
	assert.equal(fields.fixIsOld(now - fields.maxFixAge, now), false);
	assert.equal(fields.fixIsOld(now - 1000, now), false);
	assert.equal(fields.fixIsOld(now + 5000, now), false);
	assert.equal(fields.fixIsOld(undefined, now), false);
	assert.equal(fields.fixIsOld(0, now), false);
	assert.equal(fields.fixIsOld('nonsense', now), false);
	assert.equal(fields.fixIsOld(String(now - 3600 * 1000), now), true);
});
