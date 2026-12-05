// Small geodesy helpers for drawing on the map (display only: every metric
// shown is computed by PostGIS on the server).

const EARTH_RADIUS_M = 6_371_008.8;

/** Point at `distanceM` along `bearingDeg` from [lon, lat] on a sphere. */
export function destination([lon, lat]: [number, number], distanceM: number, bearingDeg: number): [number, number] {
  const d = distanceM / EARTH_RADIUS_M;
  const b = (bearingDeg * Math.PI) / 180;
  const p1 = (lat * Math.PI) / 180;
  const l1 = (lon * Math.PI) / 180;
  const p2 = Math.asin(Math.sin(p1) * Math.cos(d) + Math.cos(p1) * Math.sin(d) * Math.cos(b));
  const l2 = l1 + Math.atan2(Math.sin(b) * Math.sin(d) * Math.cos(p1), Math.cos(d) - Math.sin(p1) * Math.sin(p2));
  return [(((l2 * 180) / Math.PI + 540) % 360) - 180, (p2 * 180) / Math.PI];
}

/** Closed polygon ring approximating a geodesic circle. */
export function circleRing(center: [number, number], radiusM: number, steps = 96): [number, number][] {
  const ring: [number, number][] = [];
  for (let i = 0; i <= steps; i++) ring.push(destination(center, radiusM, (360 * i) / steps));
  return ring;
}
