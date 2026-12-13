/*
 * Map rotation.
 *
 * The bearing is the compass direction at the top of the screen, in degrees
 * clockwise from north: 0 is north up, 90 is east up. The map content is
 * turned by -bearing.
 *
 * Leaflet 1.x cannot rotate, so MapRotation.Leaflet turns Leaflet's map pane
 * around the center of the map container and leaves Leaflet itself working
 * in the unturned frame (the "map frame"). The places where a screen
 * position enters Leaflet (mouse and touch positions, the drag offset) are
 * turned into the map frame; the places where the map frame reaches the
 * screen (tiles to load, marker icons, fitting bounds) are turned out of it.
 * The engine converts the positions it hands to the app (MapEngines.Base
 * latLngToContainerPoint and containerPointToLatLng) the same way.
 */

var MapRotation = {

	/* a two-finger turn smaller than this stays a pinch, so zooming does not turn the map by accident */
	gestureThreshold: 15,
	/* a turn that ends this close to north up snaps to north up */
	snapToNorth: 7,
	/* duration of an animated turn, e.g. back to north up */
	animationMs: 300,

	/* degrees in [0, 360) */
	normalize: function (inDegrees) {
		var d = Number(inDegrees) % 360;
		if (!isFinite(d)) return 0;
		if (d < 0) d += 360;
		/* -0 and 360 - tiny both read as 0 */
		return (d === 0 || d >= 360) ? 0 : d;
	},
	/* degrees in (-180, 180] */
	signed: function (inDegrees) {
		var d = this.normalize(inDegrees);
		return d > 180 ? d - 360 : d;
	},
	/* (x, y) turned clockwise on the screen (y pointing down) by inDegrees */
	rotate: function (inX, inY, inDegrees) {
		var rad = inDegrees * Math.PI / 180;
		var cos = Math.cos(rad);
		var sin = Math.sin(rad);
		return {x: inX * cos - inY * sin, y: inX * sin + inY * cos};
	},
	/* screen position of a map frame position: the content is turned by -bearing around inCenter */
	toScreen: function (inPoint, inCenter, inBearing) {
		var p = this.rotate(inPoint.x - inCenter.x, inPoint.y - inCenter.y, -inBearing);
		return {x: inCenter.x + p.x, y: inCenter.y + p.y};
	},
	/* map frame position of a screen position */
	fromScreen: function (inPoint, inCenter, inBearing) {
		var p = this.rotate(inPoint.x - inCenter.x, inPoint.y - inCenter.y, inBearing);
		return {x: inCenter.x + p.x, y: inCenter.y + p.y};
	},
	/* size of the upright box that holds a inWidth x inHeight box turned by inBearing */
	coveringSize: function (inWidth, inHeight, inBearing) {
		var rad = inBearing * Math.PI / 180;
		var cos = Math.abs(Math.cos(rad));
		var sin = Math.abs(Math.sin(rad));
		return {x: inWidth * cos + inHeight * sin, y: inWidth * sin + inHeight * cos};
	},
	/* direction from the first touch to the second, degrees clockwise on the screen */
	touchAngle: function (inA, inB) {
		return Math.atan2(inB.clientY - inA.clientY, inB.clientX - inA.clientX) * 180 / Math.PI;
	},

	/*
	 * Two-finger rotation, for the engines that read the touches themselves.
	 * Feed it the touch lists; it calls inOnTurn(bearing) while the fingers
	 * turn, once the turn passed gestureThreshold, and inOnEnd(bearing) when
	 * they are lifted after such a turn.
	 */
	Gesture: function (inGetBearing, inOnTurn, inOnEnd) {
		this.getBearing = inGetBearing;
		this.onTurn = inOnTurn;
		this.onEnd = inOnEnd;
		this.active = false;
		this.turning = false;
	},

	/* bearing a turn ends on: north up when close to it */
	settle: function (inBearing) {
		return Math.abs(this.signed(inBearing)) < this.snapToNorth ? 0 : this.normalize(inBearing);
	}
};

MapRotation.Gesture.prototype = {
	touches: function (inTouches) {
		if (inTouches.length != 2) {
			this.end();
			return;
		}
		var angle = MapRotation.touchAngle(inTouches[0], inTouches[1]);
		if (!this.active) {
			this.active = true;
			this.turning = false;
			this.startAngle = angle;
			this.startBearing = this.getBearing();
			return;
		}
		var turned = MapRotation.signed(angle - this.startAngle);
		if (!this.turning) {
			if (Math.abs(turned) < MapRotation.gestureThreshold) return;
			/* go on from here, so the map does not jump by the threshold */
			this.turning = true;
			this.startAngle = angle;
			this.startBearing = this.getBearing();
			return;
		}
		/* fingers turning clockwise turn the content clockwise: the bearing goes down */
		this.onTurn(MapRotation.normalize(this.startBearing - turned));
	},
	end: function () {
		var turned = this.turning;
		this.active = false;
		this.turning = false;
		if (turned && this.onEnd) this.onEnd(this.getBearing());
	}
};

/*
 * Rotation for a Leaflet 1.9 map: new MapRotation.Leaflet(map). It fires
 * "rotate" on the map whenever the bearing changes.
 */
MapRotation.Leaflet = function (inMap) {
	MapRotation.patchLeaflet();
	var map = this.map = inMap;
	var self = this;
	this.bearing = 0;
	this.gestures = true;
	map._rotation = this;

	/* the pane that turns, between the container and Leaflet's map pane; the controls stay upright outside it */
	var container = map.getContainer();
	this.pane = L.DomUtil.create("div", "leaflet-rotate-pane");
	container.insertBefore(this.pane, map.getPane("mapPane"));
	this.pane.appendChild(map.getPane("mapPane"));

	/* every mouse and touch position Leaflet reads goes through here (TouchZoom, wheel, clicks, double tap) */
	map.mouseEventToContainerPoint = function (e) {
		return self.fromScreen(L.DomEvent.getMousePosition(e, container));
	};

	/* Fitting bounds: what has to fit on the screen is the turned box */
	var getBoundsZoom = map.getBoundsZoom;
	map.getBoundsZoom = function (inBounds, inInside, inPadding) {
		if (!self.bearing) return getBoundsZoom.apply(this, arguments);
		return self.boundsZoom(L.latLngBounds(inBounds), inInside, L.point(inPadding || [0, 0]));
	};
	var getBoundsCenterZoom = map._getBoundsCenterZoom;
	map._getBoundsCenterZoom = function (inBounds, inOptions) {
		var result = getBoundsCenterZoom.apply(this, arguments);
		if (!self.bearing || result.zoom === Infinity) return result;
		/* Leaflet moves the center by half the padding difference, a screen offset */
		var options = inOptions || {};
		var tl = L.point(options.paddingTopLeft || options.padding || [0, 0]);
		var br = L.point(options.paddingBottomRight || options.padding || [0, 0]);
		var offset = br.subtract(tl).divideBy(2);
		if (!offset.x && !offset.y) return result;
		var turned = MapRotation.rotate(offset.x, offset.y, self.bearing);
		var center = this.project(result.center, result.zoom).subtract(offset).add([turned.x, turned.y]);
		return {center: this.unproject(center, result.zoom), zoom: result.zoom};
	};

	/* Dragging: Leaflet moves the map pane by the finger's screen offset, which has to be turned into the map frame */
	if (map.dragging) {
		/* the handler creates its Draggable when it is first enabled, which L.map() did */
		var draggable = map.dragging._draggable;
		if (draggable) {
			draggable.on("predrag", function () {
				if (!self.bearing || this._newPos === this._rotatedPos) return;
				/* Leaflet divided the offset by the turned pane's scale: its bounding box, not a CSS scale */
				var scale = this._parentScale || {x: 1, y: 1};
				var dx = (this._newPos.x - this._startPos.x) * scale.x;
				var dy = (this._newPos.y - this._startPos.y) * scale.y;
				var turned = MapRotation.rotate(dx, dy, self.bearing);
				this._newPos = this._startPos.add([turned.x, turned.y]);
				this._rotatedPos = this._newPos;
			});
		}
	}

	this.touchHandler = this.watchTouches(container);
	map.on("resize", this.apply, this);
};

MapRotation.Leaflet.prototype = {
	getBearing: function () {
		return this.bearing;
	},
	/* inAnimate: turn over MapRotation.animationMs, along the shorter way */
	setBearing: function (inBearing, inAnimate) {
		var target = MapRotation.normalize(inBearing);
		this.stopAnimation();
		if (!inAnimate || target == this.bearing || typeof requestAnimationFrame == "undefined") {
			this.bearing = target;
			this.apply();
			return;
		}
		var from = this.bearing;
		var change = MapRotation.signed(target - from);
		var start = Date.now();
		var self = this;
		var step = function () {
			var t = Math.min(1, (Date.now() - start) / MapRotation.animationMs);
			var eased = 1 - Math.pow(1 - t, 3);
			self.bearing = (t >= 1) ? target : MapRotation.normalize(from + change * eased);
			self.apply();
			self.animation = (t < 1) ? requestAnimationFrame(step) : null;
		};
		this.animation = requestAnimationFrame(step);
	},
	stopAnimation: function () {
		if (this.animation) cancelAnimationFrame(this.animation);
		this.animation = null;
	},
	setGestures: function (inEnabled) {
		this.gestures = !!inEnabled;
		if (!this.gestures) this.gesture.end();
	},
	center: function () {
		var size = this.map.getSize();
		return {x: size.x / 2, y: size.y / 2};
	},
	/* L.Point on the screen (container) to L.Point in the map frame, and back */
	fromScreen: function (inPoint) {
		if (!this.bearing) return L.point(inPoint.x, inPoint.y);
		var p = MapRotation.fromScreen(inPoint, this.center(), this.bearing);
		return L.point(p.x, p.y);
	},
	toScreen: function (inPoint) {
		if (!this.bearing) return L.point(inPoint.x, inPoint.y);
		var p = MapRotation.toScreen(inPoint, this.center(), this.bearing);
		return L.point(p.x, p.y);
	},
	/* Leaflet's getBoundsZoom, with the turned size of the bounds */
	boundsZoom: function (inBounds, inInside, inPadding) {
		var map = this.map;
		var zoom = map.getZoom() || 0;
		var size = map.getSize().subtract(inPadding);
		var span = L.bounds(map.project(inBounds.getSouthEast(), zoom), map.project(inBounds.getNorthWest(), zoom)).getSize();
		var turned = MapRotation.coveringSize(span.x, span.y, this.bearing);
		var scalex = size.x / turned.x;
		var scaley = size.y / turned.y;
		var scale = inInside ? Math.max(scalex, scaley) : Math.min(scalex, scaley);
		var snap = L.Browser.any3d ? map.options.zoomSnap : 1;
		zoom = map.getScaleZoom(scale, zoom);
		if (snap) {
			zoom = Math.round(zoom / (snap / 100)) * (snap / 100);
			zoom = inInside ? Math.ceil(zoom / snap) * snap : Math.floor(zoom / snap) * snap;
		}
		return Math.max(map.getMinZoom(), Math.min(map.getMaxZoom(), zoom));
	},
	apply: function () {
		var map = this.map;
		this.pane.style.transform = this.bearing ? "rotate(" + (-this.bearing) + "deg)" : "";
		/* marker icons stay upright */
		map.eachLayer(function (inLayer) {
			if (inLayer instanceof L.Marker && inLayer._icon) inLayer.update();
		});
		this.scheduleTiles();
		map.fire("rotate", {bearing: this.bearing});
	},
	/* the turned screen needs other tiles; ask once per frame, not per touch move */
	scheduleTiles: function () {
		if (this.tilesPending) return;
		this.tilesPending = true;
		var self = this;
		var update = function () {
			self.tilesPending = false;
			if (!self.map._loaded) return;
			self.map.eachLayer(function (inLayer) {
				if (inLayer instanceof L.GridLayer && inLayer._map) inLayer._update();
			});
		};
		if (typeof requestAnimationFrame != "undefined") requestAnimationFrame(update);
		else setTimeout(update, 0);
	},
	watchTouches: function (inContainer) {
		var self = this;
		this.gesture = new MapRotation.Gesture(function () {
			return self.bearing;
		}, function (inBearing) {
			self.stopAnimation();
			self.bearing = inBearing;
			self.apply();
		}, function (inBearing) {
			var settled = MapRotation.settle(inBearing);
			if (settled != inBearing) self.setBearing(settled, true);
			self.map.fire("rotateend", {bearing: settled});
		});
		var handler = function (inEvent) {
			if (!self.gestures) return;
			if (inEvent.type == "touchend" || inEvent.type == "touchcancel") {
				if (inEvent.touches.length != 2) self.gesture.end();
				return;
			}
			self.gesture.touches(inEvent.touches);
		};
		/* capture: before Leaflet's TouchZoom reads the same move, so it pins the pinch point at the new bearing */
		["touchstart", "touchmove", "touchend", "touchcancel"].forEach(function (inType) {
			inContainer.addEventListener(inType, handler, {capture: true, passive: true});
		});
		return handler;
	}
};

/* Changes to Leaflet's classes, once; they do nothing on a map without rotation */
MapRotation.patchLeaflet = function () {
	if (L._lunaRotation) return;
	L._lunaRotation = true;

	var bearingOf = function (inMap) {
		return (inMap && inMap._rotation) ? inMap._rotation.bearing : 0;
	};

	/* load the tiles under the whole turned screen, not only under the unturned box */
	var tiledPixelBounds = L.GridLayer.prototype._getTiledPixelBounds;
	L.GridLayer.prototype._getTiledPixelBounds = function (inCenter) {
		var bounds = tiledPixelBounds.call(this, inCenter);
		var bearing = bearingOf(this._map);
		if (!bearing) return bounds;
		var center = bounds.getCenter();
		var size = bounds.getSize();
		var covering = MapRotation.coveringSize(size.x, size.y, bearing);
		var half = L.point(covering.x / 2, covering.y / 2);
		return L.bounds(center.subtract(half), center.add(half));
	};

	/* marker icons turn back around their anchor, so pins stay upright */
	var setPos = L.Marker.prototype._setPos;
	L.Marker.prototype._setPos = function (inPos) {
		setPos.call(this, inPos);
		var icon = this._icon;
		if (!icon) return;
		var bearing = bearingOf(this._map);
		if (!bearing) {
			icon.style.transformOrigin = "";
			return;
		}
		var options = (this.options.icon && this.options.icon.options) || {};
		var anchor = options.iconAnchor ? L.point(options.iconAnchor) :
			(options.iconSize ? L.point(options.iconSize).divideBy(2) : L.point(0, 0));
		icon.style.transformOrigin = anchor.x + "px " + anchor.y + "px";
		icon.style.transform += " rotate(" + bearing + "deg)";
	};
};
