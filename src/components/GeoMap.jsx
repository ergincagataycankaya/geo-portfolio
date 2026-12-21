import { memo, useCallback, useEffect, useRef, useState } from 'react';
import { MapContainer, TileLayer, Marker, Popup, Pane, ZoomControl, useMap } from 'react-leaflet';
import L from 'leaflet';
import { categoryColors } from '../data';

const WORLD_VIEW = { center: [30, -10], zoom: 3 };

// Keyless Esri services only: CARTO started watermarking tiles with "API key
// required", so every source here must work without a key. Each list is tried
// in order; later entries are mirrors used if the first keeps failing.
const esri = (host, service) =>
  `https://${host}.arcgisonline.com/ArcGIS/rest/services/${service}/MapServer/tile/{z}/{y}/{x}`;
const TILE_SOURCES = {
  imagery: [esri('services', 'World_Imagery'), esri('server', 'World_Imagery')],
  labels: [
    esri('services', 'Reference/World_Boundaries_and_Places'),
    esri('server', 'Reference/World_Boundaries_and_Places'),
  ],
};
const MAX_TILE_ERRORS = 6;

/** Tile layer that moves to the next mirror after repeated tile failures. */
const FallbackTileLayer = memo(function FallbackTileLayer({ urls, attribution }) {
  const [index, setIndex] = useState(0);
  const errors = useRef(0);
  const onTileError = useCallback(() => {
    errors.current += 1;
    if (errors.current >= MAX_TILE_ERRORS && index < urls.length - 1) {
      errors.current = 0;
      setIndex((i) => i + 1);
    }
  }, [index, urls.length]);

  return (
    <TileLayer
      key={urls[index]}
      url={urls[index]}
      attribution={attribution}
      maxZoom={18}
      maxNativeZoom={17}
      crossOrigin
      eventHandlers={{ tileerror: onTileError }}
    />
  );
});

/** Classic teardrop pin, tinted by the category it represents. */
const pinIcon = (color, active) =>
  L.divIcon({
    className: '',
    html: `<svg class="pin${active ? ' is-active' : ''}" style="color:${color}" width="26" height="38" viewBox="0 0 27 41" xmlns="http://www.w3.org/2000/svg">
      <path d="M13.5 0C6 0 0 6 0 13.5 0 23 13.5 41 13.5 41S27 23 27 13.5C27 6 21 0 13.5 0z" fill="${color}"/>
      <circle cx="13.5" cy="13.5" r="5.5" fill="#0d1117"/>
    </svg>`,
    iconSize: [26, 38],
    iconAnchor: [13, 38],
    popupAnchor: [0, -34],
  });

/** Recenters the map whenever the selected place changes, without remounting it. */
const FlyTo = memo(function FlyTo({ target }) {
  const map = useMap();
  useEffect(() => {
    if (!target) return;

    let cancelled = false;
    const leaveRoomForDetailPanel = () => {
      if (cancelled) return;
      const mapElement = map.getContainer();
      const panel = mapElement.parentElement?.querySelector('[data-map-detail-panel]');
      if (!panel) return;

      const panelTop = panel.getBoundingClientRect().top - mapElement.getBoundingClientRect().top;
      const markerY = map.latLngToContainerPoint([target.lat, target.lon]).y;
      const overlap = markerY - (panelTop - 12);
      if (overlap > 0) map.panBy([0, overlap], { animate: true });
    };

    map.whenReady(() => {
      map.once('moveend', leaveRoomForDetailPanel);
      map.flyTo([target.lat, target.lon], Math.max(map.getZoom(), 5), { duration: 0.9 });
    });

    return () => {
      cancelled = true;
      map.off('moveend', leaveRoomForDetailPanel);
    };
  }, [target, map]);
  return null;
});

/** Sits under Leaflet's own zoom stack and returns the map to the world view. */
const ResetViewButton = memo(function ResetViewButton() {
  const map = useMap();
  const ref = useRef(null);

  useEffect(() => {
    if (ref.current) L.DomEvent.disableClickPropagation(ref.current);
  }, []);

  const reset = useCallback(() => {
    map.flyTo(WORLD_VIEW.center, WORLD_VIEW.zoom, { duration: 0.9 });
  }, [map]);

  return (
    <button
      ref={ref}
      type="button"
      onClick={reset}
      title="Reset view"
      aria-label="Reset view"
      className="map-btn absolute right-[10px] top-[82px] z-[1000] cursor-pointer"
    >
      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
        <circle cx="12" cy="12" r="9" />
        <path d="M3 12h18M12 3a15 15 0 0 1 0 18a15 15 0 0 1 0-18z" />
      </svg>
    </button>
  );
});

const PlaceMarker = memo(function PlaceMarker({ place, active, onSelectPlace }) {
  const color = categoryColors[place.entries[0].category];

  return (
    <Marker
      position={[place.lat, place.lon]}
      icon={pinIcon(color, active)}
      eventHandlers={{ click: () => onSelectPlace(place.key) }}
    >
      <Popup>
        {place.place} · {place.entries.length} {place.entries.length === 1 ? 'entry' : 'entries'}
      </Popup>
    </Marker>
  );
});

const GeoMap = memo(function GeoMap({ places, activeKey, onSelectPlace }) {
  const activePlace = places.find((place) => place.key === activeKey) ?? null;

  return (
  <MapContainer
    center={WORLD_VIEW.center}
    zoom={WORLD_VIEW.zoom}
    minZoom={2}
    worldCopyJump
    zoomControl={false}
    className="h-full w-full"
  >
    <ZoomControl position="topright" />
    {/* Imagery is darkened by CSS; labels ride in a pane above so they stay crisp. */}
    <Pane name="imagery" className="leaflet-imagery-pane" style={{ zIndex: 200 }}>
      <FallbackTileLayer
        urls={TILE_SOURCES.imagery}
        attribution="&copy; Esri, Maxar, Earthstar Geographics"
      />
    </Pane>
    <Pane name="labels" className="leaflet-labels-pane" style={{ zIndex: 250 }}>
      <FallbackTileLayer
        urls={TILE_SOURCES.labels}
        attribution="&copy; Esri"
      />
    </Pane>

    {places.map((place) => (
      <PlaceMarker
        key={place.key}
        place={place}
        active={activeKey === place.key}
        onSelectPlace={onSelectPlace}
      />
    ))}

    <FlyTo target={activePlace} />
    <ResetViewButton />
  </MapContainer>
  );
});

export default GeoMap;
