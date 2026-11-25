import {test} from 'node:test';
import assert from 'node:assert/strict';
import {
  originalRegions,
  colorMask,
  csvCell,
  formatPhysicalArea,
  buildGeoJsonFeatureCollection,
} from '../dist/change-utils.mjs';
import {wgs84ToGcj02, gcj02ToWgs84} from '../dist/map-view.js';

test('scaled analysis coordinates map to original pixels without changing analysis area', () => {
  const [r] = originalRegions({width:512,height:256,regions:[{xmin:100,ymin:50,xmax:150,ymax:80,pixels:1000}]}, 2048, 1024);
  assert.deepEqual([r.xmin,r.ymin,r.xmax,r.ymax], [400,200,600,320]);
  assert.deepEqual(r.center,[500,260]);
  assert.equal(r.pixels,1000);
});
test('binary mask background is transparent rather than covering the entire image', () => {
  const rgba = new Uint8ClampedArray([0,0,0,255,255,255,255,255]);
  colorMask(rgba);
  assert.equal(rgba[3],0); assert.equal(rgba[7],180);
});
test('CSV quotes multiline notes and escapes spreadsheet formulas', () => {
  assert.equal(csvCell('a,"b"\nc'),'"a,""b""\nc"');
  assert.equal(csvCell('=1+2'),'"\'=1+2"');
});
test('originalRegions computes WGS-84 coordinates, physical area (sqm/mu), and valid GeoJSON polygons', () => {
  const geoMeta = {
    crs: 'WGS-84',
    bounds: { west: 121.90, south: 30.88, east: 121.94, north: 30.92 },
    gsdMetersX: 2.0,
    gsdMetersY: 2.0,
  };
  const [r] = originalRegions({
    width: 500,
    height: 500,
    regions: [{
      id: 1, xmin: 100, ymin: 100, xmax: 200, ymax: 200, pixels: 250,
      polygon: [[100, 100], [200, 100], [200, 200], [100, 200]],
    }],
  }, 1000, 1000, geoMeta);
  // scale = 2x2 => 4x original pixels (1000 px), each px = 2m * 2m = 4 sqm => 4000 sqm = 6.0 mu
  assert.equal(r.areaSqm, 4000);
  assert.equal(r.areaMu, 6);
  assert.deepEqual(r.centerGeo, [121.912, 30.908]);
  assert.match(formatPhysicalArea(4000), /4,000 ㎡（6\.00 亩）/);

  const fc = buildGeoJsonFeatureCollection([r], { 1: { status: 'confirmed', note: '新增厂房' } }, { model: 'changeformer' });
  assert.equal(fc.type, 'FeatureCollection');
  assert.equal(fc.features.length, 1);
  const ring = fc.features[0].geometry.coordinates[0];
  assert.deepEqual(ring[0], ring[ring.length - 1]);
  assert.equal(fc.features[0].properties.area_sqm, 4000);
  assert.equal(fc.features[0].properties.audit_status, 'confirmed');
});
test('gcj02ToWgs84 inverts wgs84ToGcj02 within sub-meter precision', () => {
  const orig = { lat: 30.8975, lng: 121.9330 };
  const gcj = wgs84ToGcj02(orig.lat, orig.lng);
  const back = gcj02ToWgs84(gcj.lat, gcj.lng);
  assert.ok(Math.abs(back.lat - orig.lat) < 1e-6);
  assert.ok(Math.abs(back.lng - orig.lng) < 1e-6);
});
