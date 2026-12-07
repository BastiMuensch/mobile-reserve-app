import assert from 'node:assert/strict';
import test from 'node:test';
import { boundingBox } from '../scripts/routing-bbox.mjs';

const distanceKm = (a: { lat: number; lng: number }, b: { lat: number; lng: number }) => {
  const rad = Math.PI / 180;
  const dLat = (b.lat - a.lat) * rad;
  const dLng = (b.lng - a.lng) * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLng / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.sqrt(h));
};

test('boundingBox covers all sites plus at least the margin', () => {
  const sites = [{ lat: 48.137, lng: 11.575 }, { lat: 48.4, lng: 12.1 }, { lat: 47.9, lng: 11.2 }];
  const bbox = boundingBox(sites, 60) as string;
  assert.match(bbox, /^-?\d+\.\d{3}(,-?\d+\.\d{3}){3}$/);
  const [minLng, minLat, maxLng, maxLat] = bbox.split(',').map(Number);
  assert.ok(distanceKm({ lat: 48.4, lng: 12.1 }, { lat: maxLat, lng: 12.1 }) >= 60);
  assert.ok(distanceKm({ lat: 47.9, lng: 11.2 }, { lat: minLat, lng: 11.2 }) >= 60);
  for (const lat of [minLat, maxLat]) {
    assert.ok(distanceKm({ lat, lng: 11.2 }, { lat, lng: minLng }) >= 60, `west at ${lat}`);
    assert.ok(distanceKm({ lat, lng: 12.1 }, { lat, lng: maxLng }) >= 60, `east at ${lat}`);
  }
  assert.ok(maxLat - minLat < 2.2, 'stays regional');
});

test('boundingBox ignores invalid points and needs at least one site', () => {
  assert.equal(boundingBox([], 60), null);
  assert.equal(boundingBox([{ lat: 0, lng: 0 }, { lat: Number.NaN, lng: 11 }, { lat: 91, lng: 11 }], 60), null);
  assert.equal(boundingBox([{ lat: 48, lng: 11 }, { lat: 0, lng: 0 }], 0), '11.000,48.000,11.000,48.000');
});
