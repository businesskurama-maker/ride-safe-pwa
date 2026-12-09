// Dark street map: land, water, roads, street names and barangay / place names only.
// Vector tiles and fonts come from OpenFreeMap (free, OpenStreetMap data, no API key).
const NAME = ['coalesce', ['get', 'name:latin'], ['get', 'name']]
const FONT = ['Noto Sans Regular']
const BOLD = ['Noto Sans Bold']

export const MAP_ATTRIBUTION =
  '<a href="https://openfreemap.org" target="_blank" rel="noopener">OpenFreeMap</a> © <a href="https://www.openmaptiles.org/" target="_blank" rel="noopener">OpenMapTiles</a> Data © <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a> contributors'

export const DARK_MAP_STYLE = {
  version: 8,
  glyphs: 'https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf',
  sources: { o: { type: 'vector', url: 'https://tiles.openfreemap.org/planet' } },
  layers: [
    { id: 'land', type: 'background', paint: { 'background-color': '#141b2d' } },
    { id: 'sea', type: 'fill', source: 'o', 'source-layer': 'water', paint: { 'fill-color': '#0a2f55' } },
    { id: 'river', type: 'line', source: 'o', 'source-layer': 'waterway', layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: { 'line-color': '#0f3c6b', 'line-width': ['interpolate', ['linear'], ['zoom'], 9, 0.8, 14, 2, 19, 7] } },
    { id: 'road', type: 'line', source: 'o', 'source-layer': 'transportation',
      filter: ['all', ['==', ['geometry-type'], 'LineString'], ['!', ['in', ['get', 'class'], ['literal', ['rail', 'transit', 'ferry', 'aerialway', 'pier']]]]],
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: {
        'line-color': ['match', ['get', 'class'], ['motorway', 'trunk', 'primary'], '#8b94b8', ['secondary', 'tertiary'], '#6b7396', '#4d5475'],
        'line-width': ['interpolate', ['exponential', 1.6], ['zoom'], 8, 0.4, 13, 1.3, 16, 4.5, 19, 16],
      } },
    { id: 'road-name', type: 'symbol', source: 'o', 'source-layer': 'transportation_name', minzoom: 13,
      layout: {
        'symbol-placement': 'line', 'text-field': NAME, 'text-font': FONT, 'text-letter-spacing': 0.04,
        'text-size': ['interpolate', ['linear'], ['zoom'], 13, 10, 17, 13, 19, 15],
      },
      paint: { 'text-color': '#c3cbe6', 'text-halo-color': '#141b2d', 'text-halo-width': 1.6 } },
    { id: 'place-small', type: 'symbol', source: 'o', 'source-layer': 'place', minzoom: 11,
      filter: ['in', ['get', 'class'], ['literal', ['village', 'suburb', 'neighbourhood', 'quarter', 'hamlet']]],
      layout: {
        'text-field': NAME, 'text-font': FONT, 'text-transform': 'uppercase', 'text-letter-spacing': 0.08, 'text-max-width': 8,
        'text-size': ['interpolate', ['linear'], ['zoom'], 11, 10, 15, 12.5, 18, 14],
      },
      paint: { 'text-color': '#6fc7f5', 'text-halo-color': '#141b2d', 'text-halo-width': 1.8 } },
    { id: 'place-big', type: 'symbol', source: 'o', 'source-layer': 'place',
      filter: ['in', ['get', 'class'], ['literal', ['city', 'town']]],
      layout: { 'text-field': NAME, 'text-font': BOLD, 'text-max-width': 8, 'text-size': ['interpolate', ['linear'], ['zoom'], 6, 12, 12, 16, 16, 19] },
      paint: { 'text-color': '#eaf4fb', 'text-halo-color': '#141b2d', 'text-halo-width': 2 } },
  ],
}
