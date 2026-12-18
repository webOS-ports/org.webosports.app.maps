/*
 * Open engine: Leaflet with OpenStreetMap based services, no API key needed.
 *  - tiles:     OpenStreetMap and other free OSM tile servers
 *  - search:    Nominatim; suggestions while typing from Photon, since the
 *               Nominatim usage policy forbids autocomplete against its API
 *  - routing:   OSRM (FOSSGIS servers, the ones openstreetmap.org uses)
 *  - elevation: Open-Meteo
 *  - offline:   areas downloaded from OpenFreeMap (OfflineAreas.js), drawn
 *               where the tiles do not load and searched when Nominatim
 *               cannot be reached
 * The service URLs can be overridden through Prefs.osmNominatimUrl,
 * Prefs.osmPhotonUrl, Prefs.osmRoutingUrl, Prefs.osmElevationUrl and
 * Prefs.osmTileUrl.
 *
 * tile.openstreetmap.org and OpenRailwayMap refuse requests that do not say
 * which application they come from. A packaged app is a file:// page; the
 * LuneOS web runtime identifies it with its own origin as the Referer,
 * file://<app id>-webos/.
 */

MapEngines.register("osm", MapEngines.extend({
	label: "OpenStreetMap",
	nativeGestures: true,
	layers: {transit: true, bike: true},
	travelModes: ["DRIVING", "WALKING", "BICYCLING"],
	/* the FOSSGIS OSRM profiles have no exclude classes, so avoidTolls/avoidHighways are unsupported */
	routeOptions: {provideRouteAlternatives: true},
	streetView: false,
	defaultMapType: "OSM",
	offlineAreas: true,

	nominatimUrl: "https://nominatim.openstreetmap.org",
	photonUrl: "https://photon.komoot.io",
	/* photon.komoot.io answers 400 to any other lang; "default" gives the local names */
	photonLanguages: ["de", "en", "fr"],
	/* typing pause before asking for suggestions, and the shortest query worth asking */
	suggestDelay: 350,
	suggestMinLength: 3,
	/* the list stays this long (ms) after the field lost the focus, and a finger may move this far (px) and still choose */
	suggestBlurDelay: 300,
	suggestTapSlop: 12,
	suggestLimit: 6,
	/* asked for, more than shown: a station or a street often comes as several OSM objects with the same name and address */
	suggestFetch: 12,
	routingUrl: "https://routing.openstreetmap.de",
	elevationUrl: "https://api.open-meteo.com/v1/elevation",
	osmAttribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',

	/* OSRM instance per travel mode, below routingUrl */
	routingProfiles: {
		DRIVING: "routed-car",
		WALKING: "routed-foot",
		BICYCLING: "routed-bike"
	},

	loadApi: function (inCallback) {
		MapEngines.loadStylesheet("lib/leaflet/leaflet.css");
		MapEngines.loadScript("lib/leaflet/leaflet.js", inCallback, function () {
			enyo.error("Cannot load lib/leaflet/leaflet.js");
		});
	},
	versionText: function () {
		return "Leaflet: v" + L.version + ", OpenStreetMap";
	},
	mapTypes: function () {
		return [
			{header: $L("Map Type (OpenStreetMap)")},
			{id: "OSM", label: $L("OpenStreetMap"), isRetina: false, icon: "assets/map-type-osm.png"},
			{id: "HOT", label: $L("Humanitarian"), isRetina: false, icon: "assets/map-type-road.png"},
			{id: "TOPO", label: $L("OpenTopoMap"), isRetina: false, icon: "assets/map-type-terrain.png"},
			{id: "CYCLOSM", label: $L("CyclOSM"), isRetina: false, icon: "assets/map-type-ocm.png"}
		];
	},
	/* the tiles looked at are kept for use without a network (TileStore); they are read with CORS */
	tiles: function (inUrl, inOptions) {
		inOptions.crossOrigin = true;
		return new (TileStore.layerClass())(inUrl, inOptions);
	},
	tileLayer: function (inId) {
		var attribution = this.osmAttribution;
		switch (inId) {
			case "HOT":
				return this.tiles("https://{s}.tile.openstreetmap.fr/hot/{z}/{x}/{y}.png", {
					maxZoom: 19,
					attribution: attribution + ', tiles style by <a href="https://www.hotosm.org/">Humanitarian OpenStreetMap Team</a> hosted by <a href="https://openstreetmap.fr/">OpenStreetMap France</a>'
				});
			case "TOPO":
				return this.tiles("https://{s}.tile.opentopomap.org/{z}/{x}/{y}.png", {
					maxZoom: 17,
					attribution: attribution + ', <a href="http://viewfinderpanoramas.org">SRTM</a> | map style: &copy; <a href="https://opentopomap.org">OpenTopoMap</a> (CC-BY-SA)'
				});
			case "CYCLOSM":
				return this.tiles("https://{s}.tile-cyclosm.openstreetmap.fr/cyclosm/{z}/{x}/{y}.png", {
					maxZoom: 20,
					attribution: attribution + ', <a href="https://www.cyclosm.org">CyclOSM</a> hosted by <a href="https://openstreetmap.fr/">OpenStreetMap France</a>'
				});
			default:
				if (Prefs.osmTileUrl) {
					return this.tiles(Prefs.osmTileUrl, {maxZoom: 19, attribution: attribution});
				}
				return this.tiles("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
					maxZoom: 19,
					attribution: attribution
				});
		}
	},
	createMap: function (inDiv, inOptions, inOnReady) {
		this.map = L.map(inDiv, {
			zoomControl: false,
			attributionControl: false,
			/* routes and circles are drawn this much beyond the screen on each side, so the corners of a rotated map have them too */
			renderer: L.svg({padding: 1})
		});
		this.rotation = new MapRotation.Leaflet(this.map);
		this.rotation.setGestures(inOptions.rotateGesture !== false);
		/* bottom right belongs to the pullout grabber, keep the attribution visible */
		L.control.attribution({position: "bottomleft", prefix: '<a href="https://leafletjs.com">Leaflet</a>'}).addTo(this.map);
		this.updateScale();
		this.map.setView(this.toLeaflet(inOptions.center), inOptions.zoom);
		this.rotation.setBearing(inOptions.bearing || 0);
		this.setMapType(inOptions.mapType);
		this.overlays = {
			transit: this.tiles("https://{s}.tiles.openrailwaymap.org/standard/{z}/{x}/{y}.png", {
				maxZoom: 19,
				attribution: 'Transit: <a href="https://www.openrailwaymap.org/">OpenRailwayMap</a> (CC-BY-SA)'
			}),
			bike: this.tiles("https://{s}.tile-cyclosm.openstreetmap.fr/cyclosm-lite/{z}/{x}/{y}.png", {
				maxZoom: 20,
				attribution: 'Bike: <a href="https://www.cyclosm.org">CyclOSM</a>'
			})
		};
		this.markerLayer = L.layerGroup().addTo(this.map);
		this.targetZoom = null;
		/* a zoom we did not start (fitBounds, pinch, wheel) replaces the pending target; ours ends when reached */
		this.map.on("zoomstart", function () {
			if (!this.startingZoom) this.targetZoom = null;
		}, this);
		this.map.on("zoomend", function () {
			if (this.targetZoom === this.map.getZoom()) this.targetZoom = null;
		}, this);
		this.routeLayer = null;
		/* the offline areas are drawn below the tiles, and show where those fail */
		this.map.createPane("offline").style.zIndex = 150;
		this.offlineLayers = [];
		this.offlineFallback = new OfflineAreas.Fallback(this.showOffline.bind(this));
		this.watchBaseLayer();
		/* Leaflet is usable right away, call back asynchronously like the Google 'idle' event */
		setTimeout(inOnReady, 0);
	},
	toLeaflet: function (inLatLng) {
		return L.latLng(inLatLng.lat(), inLatLng.lng());
	},
	fromLeaflet: function (inLatLng) {
		return new MapEngines.LatLng(inLatLng.lat, inLatLng.lng);
	},
	resize: function () {
		this.map.invalidateSize();
	},
	updateScale: function () {
		if (this.scale) this.map.removeControl(this.scale);
		var imperial = (Prefs.lengthUnits == "imperial");
		this.scale = L.control.scale({position: "bottomleft", metric: !imperial, imperial: imperial}).addTo(this.map);
	},
	getCenter: function () { return this.fromLeaflet(this.map.getCenter()); },
	setCenter: function (inLatLng) { this.map.setView(this.toLeaflet(inLatLng), this.map.getZoom(), {animate: false}); },
	panTo: function (inLatLng) { this.map.panTo(this.toLeaflet(inLatLng)); },
	/* a screen offset, turned into the map frame Leaflet pans in */
	panBy: function (inX, inY) {
		var offset = MapRotation.rotate(inX, inY, this.rotation.getBearing());
		this.map.panBy([offset.x, offset.y]);
	},
	/* while a zoom animates getZoom() still reports the old level, so repeated taps on +/- would get lost */
	getZoom: function () { return (this.targetZoom !== null && this.targetZoom !== undefined) ? this.targetZoom : this.map.getZoom(); },
	setZoom: function (inZoom) {
		var zoom = Math.max(this.map.getMinZoom(), Math.min(this.map.getMaxZoom(), inZoom));
		if (zoom == this.map.getZoom()) {
			this.targetZoom = null;
			return;
		}
		this.targetZoom = zoom;
		/* Leaflet fires zoomstart from inside setZoom() */
		this.startingZoom = true;
		try {
			this.map.setZoom(zoom);
		} finally {
			this.startingZoom = false;
		}
	},
	fitLatLngs: function (inLatLngs) {
		var points = [];
		for (var i = 0; i < inLatLngs.length; i++) {
			points.push(this.toLeaflet(inLatLngs[i]));
		}
		if (points.length) this.map.fitBounds(L.latLngBounds(points), {maxZoom: 17});
	},
	/* viewport: {south, west, north, east} */
	fitViewport: function (inViewport) {
		this.map.fitBounds([[inViewport.south, inViewport.west], [inViewport.north, inViewport.east]]);
	},
	setMapType: function (inId) {
		if (this.baseLayer) this.map.removeLayer(this.baseLayer);
		this.baseLayer = this.tileLayer(String(inId).replace(/_HDPI$/, ""));
		/* before addTo(), which fires the first "loading" */
		this.watchBaseLayer();
		this.baseLayer.addTo(this.map);
		this.baseLayer.bringToBack();
	},
	watchBaseLayer: function () {
		var fallback = this.offlineFallback;
		var layer = this.baseLayer;
		if (!fallback || !layer || layer.offlineWatched) return;
		layer.offlineWatched = true;
		layer.on("loading", function () { fallback.loading(); });
		layer.on("tileerror", function (inEvent) { fallback.tileError(inEvent.coords.z, inEvent.coords.x, inEvent.coords.y); });
		layer.on("load", function () { fallback.load(); });
	},
	showOffline: function (inShown) {
		this.offlineShown = inShown;
		this.offlineLayers.forEach(function (inLayer) {
			this.map.removeLayer(inLayer);
		}, this);
		this.offlineLayers = [];
		if (!inShown || !OfflineAreas.list().length) return;
		OfflineAreas.loadLibrary(function () {
			/* gone online again, or shown twice, while the library loaded */
			if (!this.offlineShown || this.offlineLayers.length) return;
			this.offlineLayers = OfflineAreas.leafletLayers({pane: "offline"});
			this.offlineLayers.forEach(function (inLayer) {
				inLayer.addTo(this.map);
			}, this);
		}.bind(this));
	},
	refreshOffline: function () {
		if (this.offlineShown) this.showOffline(true);
	},
	canRotate: function () { return true; },
	getBearing: function () { return this.rotation ? this.rotation.getBearing() : 0; },
	setBearing: function (inBearing, inAnimate) { if (this.rotation) this.rotation.setBearing(inBearing, inAnimate); },
	setRotateGesture: function (inEnabled) { if (this.rotation) this.rotation.setGestures(inEnabled); },
	/* the box around the screen's corners: Leaflet's getBounds() is the unrotated frame */
	getBounds: function () {
		if (!this.rotation || !this.rotation.getBearing()) return this.map.getBounds();
		var size = this.map.getSize();
		var corners = [[0, 0], [size.x, 0], [size.x, size.y], [0, size.y]];
		var bounds = L.latLngBounds([]);
		for (var i = 0; i < corners.length; i++) {
			bounds.extend(this.map.containerPointToLatLng(this.rotation.fromScreen(L.point(corners[i][0], corners[i][1]))));
		}
		return bounds;
	},
	getViewport: function () {
		var b = this.getBounds();
		return {south: b.getSouth(), west: b.getWest(), north: b.getNorth(), east: b.getEast()};
	},
	setLayer: function (inName, inEnabled) {
		var layer = this.overlays[inName];
		if (!layer || !this.layers[inName]) return;
		if (inEnabled) {
			layer.addTo(this.map);
		} else {
			this.map.removeLayer(layer);
		}
	},
	eventName: function (inEvent) {
		/* "rotate" is fired by MapRotation.Leaflet under its own name */
		return (inEvent == "idle") ? "moveend" : (inEvent == "bounds_changed") ? "move" : inEvent;
	},
	on: function (inEvent, inHandler) {
		this.map.on(this.eventName(inEvent), function () { inHandler(); });
	},
	once: function (inEvent, inHandler) {
		this.map.once(this.eventName(inEvent), function () { inHandler(); });
	},
	latLngToContainerPoint: function (inLatLng) {
		var point = this.rotation.toScreen(this.map.latLngToContainerPoint(this.toLeaflet(inLatLng)));
		return {x: Math.floor(point.x), y: Math.floor(point.y)};
	},
	containerPointToLatLng: function (inPoint) {
		return this.fromLeaflet(this.map.containerPointToLatLng(this.rotation.fromScreen(L.point(inPoint.x, inPoint.y))));
	},
	getOverlayContainer: function () {
		return this.map.getContainer();
	},
	getPanContainer: function () {
		return this.map.getContainer();
	},

	addMarker: function (inOptions) {
		var size = inOptions.size;
		var anchor = (inOptions.anchor == "center") ? [size / 2, size / 2] : [size / 2, size];
		var handle = L.marker(this.toLeaflet(inOptions.position), {
			icon: L.icon({iconUrl: inOptions.iconUrl, iconSize: [size, size], iconAnchor: anchor}),
			title: inOptions.title || "",
			keyboard: false
		});
		var layer = this.markerLayer;
		var self = this;
		layer.addLayer(handle);
		var marker = {
			handle: handle,
			iconUrl: inOptions.iconUrl,
			getPosition: function () { return self.fromLeaflet(handle.getLatLng()); },
			setPosition: function (inLatLng) { handle.setLatLng(self.toLeaflet(inLatLng)); },
			remove: function () { layer.removeLayer(handle); },
			restore: function () { layer.addLayer(handle); },
			onClick: function (inHandler) {
				handle.off("click");
				handle.on("click", function () { inHandler(); });
			}
		};
		if (inOptions.onClick) marker.onClick(inOptions.onClick);
		return marker;
	},
	addCircle: function (inOptions) {
		var self = this;
		var handle = L.circle(this.toLeaflet(inOptions.center), {
			radius: inOptions.radius,
			interactive: false,
			fillColor: "#60bbe5",
			fillOpacity: 0.1,
			color: "#60bbe5",
			opacity: 0.4,
			weight: 1
		}).addTo(this.map);
		return {
			handle: handle,
			setCenter: function (inLatLng) { handle.setLatLng(self.toLeaflet(inLatLng)); },
			setRadius: function (inRadius) { handle.setRadius(inRadius); },
			remove: function () { self.map.removeLayer(handle); }
		};
	},
	fitCircle: function (inCircle) {
		this.map.fitBounds(inCircle.handle.getBounds());
	},

	/* Nominatim's usage policy forbids search-as-you-type, so search on Enter only */
	/*
	 * Enter runs a Nominatim search and shows all its results. While typing,
	 * a list of Photon suggestions opens under the field; a tap, or Up/Down
	 * and Enter, picks one. Escape closes the list.
	 */
	attachSearch: function (inInputNode, inOnPlaces, inOnError) {
		var engine = this;
		var list = document.createElement("div");
		var items = [];
		var selected = -1;
		var timer = null;
		/* answers to a request older than the last keystroke, Enter or blur are dropped */
		var generation = 0;
		list.className = "osm-suggestions";
		list.style.display = "none";
		document.body.appendChild(list);

		var blurTimer = null;
		var hide = function () {
			clearTimeout(timer);
			clearTimeout(blurTimer);
			generation++;
			items = [];
			selected = -1;
			list.style.display = "none";
			list.innerHTML = "";
		};
		var highlight = function (inIndex) {
			selected = inIndex;
			for (var i = 0; i < list.childNodes.length; i++) {
				list.childNodes[i].className = "osm-suggestion" + (i == selected ? " selected" : "");
			}
		};
		var choose = function (inPlace) {
			hide();
			/*
			 * Leave the field first: an on-screen keyboard still composing the
			 * typed word would put it back over the name, and the keyboard is
			 * not needed any more.
			 */
			if (document.activeElement == inInputNode) inInputNode.blur();
			inInputNode.value = inPlace.name;
			inOnPlaces([inPlace]);
			/* the same as leaving the field after typing: the main search shows its clear button */
			var change = document.createEvent("HTMLEvents");
			change.initEvent("change", true, false);
			inInputNode.dispatchEvent(change);
		};
		var row = function (inPlace, inIndex) {
			var div = document.createElement("div");
			var name = document.createElement("div");
			var address = document.createElement("div");
			div.className = "osm-suggestion";
			name.className = "osm-suggestion-name";
			address.className = "osm-suggestion-address";
			name.textContent = inPlace.name;
			address.textContent = inPlace.vicinity;
			div.appendChild(name);
			div.appendChild(address);
			/* keep the focus in the field, so its blur does not close the list before the tap lands */
			div.addEventListener("mousedown", function (inEvent) {
				inEvent.preventDefault();
			}, false);
			div.addEventListener("click", function () {
				choose(inPlace);
			}, false);
			/*
			 * A finger: chosen when it lifts where it came down. Not every
			 * touch ends in a click (the field can lose the focus to the
			 * touch, and a finger that slides a little gets none).
			 */
			var from = null;
			div.addEventListener("touchstart", function (inEvent) {
				var touch = inEvent.changedTouches[0];
				from = (inEvent.touches.length == 1) ? {x: touch.clientX, y: touch.clientY} : null;
			}, false);
			div.addEventListener("touchend", function (inEvent) {
				var touch = inEvent.changedTouches[0];
				var near = from && Math.abs(touch.clientX - from.x) < engine.suggestTapSlop && Math.abs(touch.clientY - from.y) < engine.suggestTapSlop;
				from = null;
				if (!near) return;
				/* no click after this one */
				inEvent.preventDefault();
				choose(inPlace);
			}, false);
			div.addEventListener("touchcancel", function () {
				from = null;
			}, false);
			div.addEventListener("mouseover", function () {
				highlight(inIndex);
			}, false);
			return div;
		};
		var show = function (inPlaces) {
			hide();
			if (!inPlaces.length) return;
			items = inPlaces;
			for (var i = 0; i < inPlaces.length; i++) {
				list.appendChild(row(inPlaces[i], i));
			}
			var rect = inInputNode.getBoundingClientRect();
			list.style.left = Math.max(0, rect.left) + "px";
			list.style.top = rect.bottom + "px";
			list.style.width = Math.max(rect.width, 240) + "px";
			list.style.display = "block";
		};
		var search = function (inQuery) {
			engine.search(inQuery, function (inError, inPlaces) {
				if (inError) {
					if (inOnError) inOnError(inError);
				} else if (!inPlaces.length) {
					if (inOnError) inOnError($L("No results"));
				} else {
					inOnPlaces(inPlaces);
				}
			});
		};

		inInputNode.addEventListener("input", function () {
			var query = inInputNode.value.replace(/^\s+|\s+$/g, "");
			hide();
			if (query.length < engine.suggestMinLength) return;
			var mine = generation;
			timer = setTimeout(function () {
				engine.suggest(query, function (inError, inPlaces) {
					/* a failed suggestion is not worth a message, Enter still searches */
					if (mine != generation || inError || document.activeElement != inInputNode) return;
					show(inPlaces);
				});
			}, engine.suggestDelay);
		}, false);
		inInputNode.addEventListener("keydown", function (inEvent) {
			switch (inEvent.keyCode) {
			case 40: /* down */
				if (!items.length) return;
				highlight(Math.min(selected + 1, items.length - 1));
				inEvent.preventDefault();
				break;
			case 38: /* up */
				if (!items.length) return;
				highlight(Math.max(selected - 1, -1));
				inEvent.preventDefault();
				break;
			case 27: /* escape */
				hide();
				break;
			case 13: /* enter */
				if (selected >= 0) {
					choose(items[selected]);
					return;
				}
				hide();
				var query = inInputNode.value.replace(/^\s+|\s+$/g, "");
				if (query) search(query);
				break;
			}
		}, false);
		/* not at once: a touch on a suggestion can take the focus before it is over */
		inInputNode.addEventListener("blur", function () {
			clearTimeout(timer);
			generation++;
			clearTimeout(blurTimer);
			blurTimer = setTimeout(hide, engine.suggestBlurDelay);
		}, false);
	},
	/* places for a partly typed query, near the map center; inCallback(error, places) */
	suggest: function (inQuery, inCallback) {
		var center = this.map.getCenter();
		/* no language chosen in the app: the system's, as Nominatim gets it from the request */
		var lang = Prefs.lang || (typeof navigator != "undefined" && navigator.language) || "";
		lang = String(lang).split(/[-_]/)[0].toLowerCase();
		var url = (Prefs.osmPhotonUrl || this.photonUrl) + "/api/?" + MapEngines.query({
			q: inQuery,
			limit: this.suggestFetch,
			lat: center.lat.toFixed(5),
			lon: center.lng.toFixed(5),
			lang: (this.photonLanguages.indexOf(lang) >= 0) ? lang : "default"
		});
		MapEngines.getJSON(url, function (inError, inData) {
			if (inError) {
				inCallback(inError);
				return;
			}
			var features = (inData && inData.features) || [];
			var places = [];
			var seen = {};
			for (var i = 0; i < features.length && places.length < this.suggestLimit; i++) {
				var place = this.placeFromPhoton(features[i]);
				if (seen.hasOwnProperty(place.formatted_address)) continue;
				seen[place.formatted_address] = true;
				places.push(place);
			}
			inCallback(null, places);
		}.bind(this));
	},
	placeFromPhoton: function (inFeature) {
		var p = inFeature.properties || {};
		var coords = inFeature.geometry.coordinates;
		var street = p.street ? p.street + (p.housenumber ? " " + p.housenumber : "") : "";
		var town = [p.postcode, p.city || p.town || p.village].filter(Boolean).join(" ");
		var name = p.name || street || p.city || p.state || p.country || "";
		/* the address below the name, without parts that repeat the name or each other */
		var parts = [];
		var candidates = [street, p.district, town, p.state, p.country];
		for (var i = 0; i < candidates.length; i++) {
			var part = candidates[i];
			if (part && part != name && parts.indexOf(part) < 0) parts.push(part);
		}
		var place = {
			id: (p.osm_type || "") + p.osm_id,
			name: name,
			vicinity: parts.join(", "),
			formatted_address: [name].concat(parts).join(", "),
			icon: "assets/lune-marker-red-64-64.png",
			types: [p.osm_key, p.osm_value],
			geometry: {
				location: new MapEngines.LatLng(coords[1], coords[0])
			}
		};
		/* extent: [west, north, east, south] */
		var e = p.extent;
		if (e && e.length == 4 && (e[0] != e[2] || e[1] != e[3])) {
			place.geometry.viewport = {south: Number(e[3]), north: Number(e[1]), west: Number(e[0]), east: Number(e[2])};
		}
		return place;
	},
	geocode: function (inQuery, inCallback) {
		this.search(inQuery, inCallback);
	},
	search: function (inQuery, inCallback) {
		var bounds = this.getBounds();
		var url = (Prefs.osmNominatimUrl || this.nominatimUrl) + "/search?" + MapEngines.query({
			format: "jsonv2",
			q: inQuery,
			limit: 10,
			extratags: 1,
			"accept-language": Prefs.lang,
			viewbox: [bounds.getWest(), bounds.getNorth(), bounds.getEast(), bounds.getSouth()].join(",")
		});
		MapEngines.getJSON(url, function (inError, inData) {
			if (inError) {
				this.searchOffline(inQuery, inError, inCallback);
				return;
			}
			var places = [];
			for (var i = 0; i < inData.length; i++) {
				places.push(this.placeFromNominatim(inData[i]));
			}
			inCallback(null, places);
		}.bind(this));
	},
	/*
	 * Nominatim could not be reached (or failed): look in the downloaded
	 * areas. Without any, or when they cannot be read, report inError; when
	 * they do not have it, say so.
	 */
	searchOffline: function (inQuery, inError, inCallback) {
		if (!OfflineAreas.supported() || !OfflineAreas.list().length) {
			inCallback(inError);
			return;
		}
		OfflineAreas.search(inQuery, this.getCenter(), function (inOfflineError, inPlaces) {
			if (inOfflineError) {
				inCallback(inError);
			} else if (!inPlaces.length) {
				inCallback($L("Not found in the downloaded maps"));
			} else {
				inCallback(null, inPlaces);
			}
		});
	},
	reverseGeocode: function (inLatLng, inCallback) {
		var url = (Prefs.osmNominatimUrl || this.nominatimUrl) + "/reverse?" + MapEngines.query({
			format: "jsonv2",
			lat: inLatLng.lat(),
			lon: inLatLng.lng(),
			zoom: 18,
			extratags: 1,
			"accept-language": Prefs.lang
		});
		MapEngines.getJSON(url, function (inError, inData) {
			if (inError) {
				inCallback(inError);
			} else if (inData.error) {
				inCallback(inData.error);
			} else {
				inCallback(null, this.placeFromNominatim(inData));
			}
		}.bind(this));
	},
	placeFromNominatim: function (inResult) {
		var place = {
			id: inResult.place_id,
			name: inResult.name || inResult.display_name.split(",")[0],
			formatted_address: inResult.display_name,
			icon: "assets/lune-marker-red-64-64.png",
			types: [inResult.category, inResult.type],
			geometry: {
				location: new MapEngines.LatLng(inResult.lat, inResult.lon)
			}
		};
		/* OSM tags shown in the place details, the Google engine fills the same fields */
		var tags = inResult.extratags || {};
		var phone = tags.phone || tags["contact:phone"];
		var website = tags.website || tags["contact:website"] || tags.url;
		if (phone) place.formatted_phone_number = phone.split(";")[0];
		if (website) place.website = website.split(";")[0];
		if (tags.opening_hours) place.opening_hours_text = tags.opening_hours;
		var bb = inResult.boundingbox;
		if (bb && bb.length == 4 && (bb[0] != bb[1] || bb[2] != bb[3])) {
			place.geometry.viewport = {south: Number(bb[0]), north: Number(bb[1]), west: Number(bb[2]), east: Number(bb[3])};
		}
		return place;
	},

	route: function (inRequest, inCallback) {
		var profile = this.routingProfiles[inRequest.travelMode];
		if (!profile) {
			inCallback($L("This travel mode is not available with OpenStreetMap"));
			return;
		}
		var points = [inRequest.origin].concat((inRequest.waypoints || []).map(function (inStop) {
			return inStop.location;
		}), [inRequest.destination]);
		var coordinates = points.map(function (inPoint) {
			return inPoint.lng() + "," + inPoint.lat();
		}).join(";");
		var url = (Prefs.osmRoutingUrl || this.routingUrl) + "/" + profile + "/route/v1/driving/" + coordinates + "?" + MapEngines.query({
			overview: "full",
			geometries: "geojson",
			steps: "true",
			alternatives: inRequest.provideRouteAlternatives ? "true" : "false"
		});
		MapEngines.getJSON(url, function (inError, inData) {
			if (inError) {
				inCallback(inError);
			} else if (inData.code != "Ok" || !inData.routes || !inData.routes.length) {
				inCallback(inData.message || inData.code || "ZERO_RESULTS");
			} else {
				inCallback(null, this.directionsFromOsrm(inData));
			}
		}.bind(this));
	},
	directionsFromOsrm: function (inData) {
		var routes = [];
		for (var r = 0; r < inData.routes.length; r++) {
			var osrmRoute = inData.routes[r];
			var steps = [];
			for (var l = 0; l < osrmRoute.legs.length; l++) {
				var legSteps = osrmRoute.legs[l].steps;
				for (var s = 0; s < legSteps.length; s++) {
					var step = legSteps[s];
					var location = new MapEngines.LatLng(step.maneuver.location[1], step.maneuver.location[0]);
					steps.push({
						leg: l,
						instructions: this.instruction(step, l, osrmRoute.legs.length),
						maneuver: this.maneuverClass(step),
						arrival: step.maneuver.type == "arrive",
						distance: {value: step.distance, text: MapEngines.formatDistance(step.distance)},
						duration: {value: step.duration, text: MapEngines.formatDuration(step.duration)},
						start_location: location,
						start_point: location
					});
				}
			}
			var path = [];
			var coords = osrmRoute.geometry.coordinates;
			for (var c = 0; c < coords.length; c++) {
				path.push([coords[c][1], coords[c][0]]);
			}
			routes.push({
				legs: [{
					distance: {value: osrmRoute.distance, text: MapEngines.formatDistance(osrmRoute.distance)},
					duration: {value: osrmRoute.duration, text: MapEngines.formatDuration(osrmRoute.duration)},
					steps: steps
				}],
				warnings: [],
				copyrights: "Routing: OSRM, FOSSGIS. Map data " + "© OpenStreetMap contributors",
				path: path
			});
		}
		return {routes: routes};
	},
	maneuverClass: function (inStep) {
		var type = inStep.maneuver.type;
		var modifier = inStep.maneuver.modifier || "straight";
		var side = (modifier.indexOf("left") >= 0) ? "left" : "right";
		switch (type) {
			case "fork":
				return "fork-" + side;
			case "on ramp":
			case "off ramp":
				return "ramp-" + side;
			case "merge":
				return "merge";
			case "roundabout":
			case "rotary":
			case "roundabout turn":
			case "exit roundabout":
			case "exit rotary":
				return (inStep.driving_side == "left") ? "roundabout-left" : "roundabout-right";
		}
		switch (modifier) {
			case "left": return "turn-left";
			case "right": return "turn-right";
			case "slight left": return "turn-slight-left";
			case "slight right": return "turn-slight-right";
			case "sharp left": return "turn-sharp-left";
			case "sharp right": return "turn-sharp-right";
		}
		return "straight";
	},
	/* inLeg of inLegCount: the arrival at the end of a leg other than the last is a stop */
	/* whole sentences, so every language can order them its own way: [without road, with road] */
	instructionTemplates: {
		turn: {
			"left": [N_("Turn left"), N_("Turn left onto {road}")],
			"right": [N_("Turn right"), N_("Turn right onto {road}")],
			"slight left": [N_("Turn slightly left"), N_("Turn slightly left onto {road}")],
			"slight right": [N_("Turn slightly right"), N_("Turn slightly right onto {road}")],
			"sharp left": [N_("Turn sharp left"), N_("Turn sharp left onto {road}")],
			"sharp right": [N_("Turn sharp right"), N_("Turn sharp right onto {road}")],
			"straight": [N_("Continue straight"), N_("Continue straight onto {road}")],
			"uturn": [N_("Make a U-turn"), N_("Make a U-turn onto {road}")]
		},
		continueOn: [N_("Continue"), N_("Continue onto {road}")],
		merge: {
			"left": [N_("Merge left"), N_("Merge left onto {road}")],
			"right": [N_("Merge right"), N_("Merge right onto {road}")],
			"straight": [N_("Merge"), N_("Merge onto {road}")]
		},
		onRamp: {
			"left": [N_("Take the ramp on the left"), N_("Take the ramp on the left onto {road}")],
			"right": [N_("Take the ramp on the right"), N_("Take the ramp on the right onto {road}")],
			"straight": [N_("Take the ramp"), N_("Take the ramp onto {road}")]
		},
		offRamp: {
			"left": [N_("Take the exit on the left"), N_("Take the exit on the left onto {road}")],
			"right": [N_("Take the exit on the right"), N_("Take the exit on the right onto {road}")],
			"straight": [N_("Take the exit"), N_("Take the exit onto {road}")]
		},
		fork: {
			"left": [N_("Keep left at the fork"), N_("Keep left at the fork onto {road}")],
			"right": [N_("Keep right at the fork"), N_("Keep right at the fork onto {road}")],
			"straight": [N_("Keep straight at the fork"), N_("Keep straight at the fork onto {road}")]
		},
		roundabout: [N_("At the roundabout, take exit {exit}"), N_("At the roundabout, take exit {exit} onto {road}")],
		exitRoundabout: [N_("Exit the roundabout"), N_("Exit the roundabout onto {road}")],
		depart: [N_("Head {heading}"), N_("Head {heading} on {road}")]
	},
	/* left, right or straight, for maneuvers that only care about the side */
	side: function (inModifier) {
		if (!inModifier) return "straight";
		if (inModifier.indexOf("left") >= 0) return "left";
		if (inModifier.indexOf("right") >= 0) return "right";
		return "straight";
	},
	instruction: function (inStep, inLeg, inLegCount) {
		var m = inStep.maneuver;
		var road = inStep.name || inStep.ref || "";
		var t = this.instructionTemplates;
		var values = {road: road ? "<b>" + this.escape(road) + "</b>" : "", exit: m.exit || 1};
		var pick = function (inPair) {
			return $LF(inPair[road ? 1 : 0], values);
		};
		switch (m.type) {
			case "depart":
				values.heading = this.headingText(m.bearing_after);
				return pick(t.depart);
			case "arrive":
				if (inLegCount && inLeg < inLegCount - 1) return $LF("Arrive at stop {n}", {n: inLeg + 1});
				return $L("Arrive at your destination");
			case "roundabout":
			case "rotary":
			case "roundabout turn":
				return pick(t.roundabout);
			case "exit roundabout":
			case "exit rotary":
				return pick(t.exitRoundabout);
			case "merge":
				return pick(t.merge[this.side(m.modifier)]);
			case "on ramp":
				return pick(t.onRamp[this.side(m.modifier)]);
			case "off ramp":
				return pick(t.offRamp[this.side(m.modifier)]);
			case "fork":
				return pick(t.fork[this.side(m.modifier)]);
			case "new name":
			case "continue":
				if (m.modifier == "uturn") return pick(t.turn.uturn);
				return pick(t.continueOn);
		}
		/* turn, end of road, notification, use lane, ... */
		return pick(t.turn[m.modifier] || t.turn.straight);
	},
	headingText: function (inBearing) {
		var names = [$L("north"), $L("northeast"), $L("east"), $L("southeast"), $L("south"), $L("southwest"), $L("west"), $L("northwest")];
		return names[Math.round((inBearing || 0) / 45) % 8];
	},
	escape: function (inText) {
		return String(inText).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
	},
	showRoute: function (inResponse, inIndex, inOptions) {
		var index = inIndex || 0;
		var options = inOptions || {};
		this.clearRoute();
		/* the other routes first, grey and tappable, so the chosen one is drawn on top */
		this.alternativeLayers = [];
		inResponse.routes.forEach(function (inRoute, inRouteIndex) {
			if (inRouteIndex == index) return;
			var line = L.polyline(inRoute.path, {
				interactive: !!options.onSelect,
				color: '#6f6f6f',
				opacity: 0.6,
				weight: 7
			}).addTo(this.map);
			if (options.onSelect) {
				line.on("click", function () { options.onSelect(inRouteIndex); });
			}
			this.alternativeLayers.push(line);
		}, this);
		this.routeLayer = L.polyline(inResponse.routes[index].path, {
			interactive: false,
			color: '#4941e3',
			opacity: 0.7,
			weight: 8
		}).addTo(this.map);
		if (options.fit !== false) {
			this.map.fitBounds(this.routeLayer.getBounds(), {
				paddingTopLeft: [20, 20],
				paddingBottomRight: [20 + (options.padRight || 0), 20]
			});
		}
	},
	clearRoute: function () {
		if (this.routeLayer) this.map.removeLayer(this.routeLayer);
		this.routeLayer = null;
		(this.alternativeLayers || []).forEach(function (inLayer) {
			this.map.removeLayer(inLayer);
		}, this);
		this.alternativeLayers = [];
	},
	elevation: function (inLatLng, inCallback) {
		var url = (Prefs.osmElevationUrl || this.elevationUrl) + "?" + MapEngines.query({
			latitude: inLatLng.lat(),
			longitude: inLatLng.lng()
		});
		MapEngines.getJSON(url, function (inError, inData) {
			if (inError) {
				inCallback(inError);
			} else if (!inData.elevation || !inData.elevation.length) {
				inCallback("No elevation");
			} else {
				inCallback(null, inData.elevation[0]);
			}
		});
	}
}));
