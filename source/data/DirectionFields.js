/* DirectionFields.js - what "Go" still has to do with a directions field
 *
 * A From or To field holds a place in one of three ways: a suggestion or a
 * marker was chosen (the route request already has its position), it says
 * "My Location" (the position is the last fix, taken when the route is asked
 * for), or it was typed in and left without choosing anything. The typed text
 * was never looked up, so Go answered "Request is not complete" with both
 * fields filled in.
 */
var DirectionFields = {
	/*
	 * inText:        what the field shows
	 * inTyped:       typed in since a place was last set on it
	 * inLocation:    the request's position for this field, if any
	 * inIsOrigin:    the From field
	 * inMyLocation:  the "My Location" label in the user's language
	 *
	 * "position": use the current position
	 * "search":   look the text up first
	 * "ready":    the request has it
	 * "empty":    nothing to route to
	 */
	need: function (inText, inTyped, inLocation, inIsOrigin, inMyLocation) {
		var text = String(inText === undefined || inText === null ? "" : inText).replace(/^\s+|\s+$/g, "");
		if (!text) {
			/* set on the request without a text, as a launch with coordinates does */
			if (inLocation && !inTyped) return "ready";
			return inIsOrigin ? "position" : "empty";
		}
		if (text == inMyLocation) return "position";
		if (inTyped || !inLocation) return "search";
		return "ready";
	},
	/* a position older than this is where the device was, not where it is */
	maxFixAge: 2 * 60 * 1000,
	/*
	 * The location service answers at once with its last position, which can
	 * be days old and a town away, and the first real fix takes a while. A
	 * route "from here" waits for that fix. inTimestamp: the position's, in
	 * ms; one without a timestamp counts as new.
	 */
	fixIsOld: function (inTimestamp, inNow) {
		var time = Number(inTimestamp);
		if (!time || isNaN(time)) return false;
		return inNow - time > this.maxFixAge;
	}
};
