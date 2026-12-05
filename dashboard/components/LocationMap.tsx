"use client";

import "maplibre-gl/dist/maplibre-gl.css";
import { useEffect, useRef } from "react";
import {
  AttributionControl,
  Map as MapLibreMap,
  NavigationControl,
  ScaleControl,
  setWorkerUrl,
  type GeoJSONSource,
} from "maplibre-gl";
import type { Source, Telemetry, TelemetryFeature } from "@/lib/api";
import { SOURCE_SLOT } from "@/lib/format";
import { circleRing } from "@/lib/geo";

// Free vector tiles, no API key, no account: https://openfreemap.org
const STYLE_URL = "https://tiles.openfreemap.org/styles/positron";

// Copied into public/ by scripts/copy-maplibre-worker.mjs (pre-build step).
setWorkerUrl("/maplibre-gl-worker.mjs");

function latestBySource(features: TelemetryFeature[]): TelemetryFeature[] {
  const latest = new Map<Source, TelemetryFeature>();
  for (const f of features) {
    const cur = latest.get(f.properties.source);
    if (!cur || f.properties.observed_at > cur.properties.observed_at) latest.set(f.properties.source, f);
  }
  return [...latest.values()];
}

function buildData(t: Telemetry) {
  const latest = latestBySource(t.features);
  const cells: GeoJSON.FeatureCollection = {
    type: "FeatureCollection",
    features: t.features.map((f) => ({
      type: "Feature",
      geometry: f.geometry,
      properties: { slot: SOURCE_SLOT[f.properties.source], latest: latest.includes(f) },
    })),
  };
  const circles: GeoJSON.FeatureCollection = {
    type: "FeatureCollection",
    features: latest
      .filter((f) => f.properties.accuracy_radius_m != null && f.properties.accuracy_radius_m > 0)
      .map((f) => ({
        type: "Feature",
        geometry: { type: "Polygon", coordinates: [circleRing(f.geometry.coordinates, f.properties.accuracy_radius_m!)] },
        properties: { slot: SOURCE_SLOT[f.properties.source] },
      })),
  };
  return { latest, cells, circles };
}

/** Reads the themed series colours so the map matches the charts in light and dark mode. */
function seriesColors(el: HTMLElement): string[] {
  const cs = getComputedStyle(el);
  return [1, 2, 3, 4].map((i) => cs.getPropertyValue(`--series-${i}`).trim() || "#888");
}

function slotColor(colors: string[]) {
  return ["match", ["get", "slot"], 1, colors[0], 2, colors[1], 3, colors[2], colors[3]] as unknown as string;
}

export default function LocationMap({
  telemetry,
  label,
  onIdle,
}: {
  telemetry: Telemetry;
  label: string;
  /** Called once the map has drawn the current data (used by the snapshot). */
  onIdle?: () => void;
}) {
  const container = useRef<HTMLDivElement>(null);
  const map = useRef<MapLibreMap | null>(null);
  const idle = useRef(onIdle);
  useEffect(() => {
    idle.current = onIdle;
  }, [onIdle]);

  useEffect(() => {
    if (!container.current) return;
    const m = new MapLibreMap({
      container: container.current,
      style: STYLE_URL,
      center: [121.53, 25.05],
      zoom: 9,
      attributionControl: false,
      cooperativeGestures: true,
    });
    m.addControl(new AttributionControl({ compact: true }));
    m.addControl(new NavigationControl({ showCompass: false }), "top-right");
    m.addControl(new ScaleControl({ unit: "metric" }), "bottom-left");
    map.current = m;
    return () => {
      m.remove();
      map.current = null;
    };
  }, []);

  useEffect(() => {
    const m = map.current;
    if (!m || !container.current) return;
    const { latest, cells, circles } = buildData(telemetry);
    const colors = seriesColors(container.current);

    const apply = () => {
      const cellSrc = m.getSource("cells") as GeoJSONSource | undefined;
      if (cellSrc) {
        void cellSrc.setData(cells);
        void (m.getSource("circles") as GeoJSONSource).setData(circles);
      } else {
        m.addSource("circles", { type: "geojson", data: circles });
        m.addSource("cells", { type: "geojson", data: cells });
        m.addLayer({
          id: "uncertainty-fill",
          type: "fill",
          source: "circles",
          paint: { "fill-color": slotColor(colors), "fill-opacity": 0.08 },
        });
        m.addLayer({
          id: "uncertainty-line",
          type: "line",
          source: "circles",
          paint: { "line-color": slotColor(colors), "line-width": 2 },
        });
        m.addLayer({
          id: "cells",
          type: "circle",
          source: "cells",
          paint: {
            "circle-color": slotColor(colors),
            "circle-radius": ["case", ["get", "latest"], 7, 4] as unknown as number,
            "circle-opacity": ["case", ["get", "latest"], 1, 0.35] as unknown as number,
            "circle-stroke-color": "#ffffff",
            "circle-stroke-width": ["case", ["get", "latest"], 2, 0] as unknown as number,
          },
        });
      }
      const coords = [
        ...latest.map((f) => f.geometry.coordinates),
        ...circles.features.flatMap((f) => (f.geometry as GeoJSON.Polygon).coordinates[0] as [number, number][]),
      ];
      if (coords.length > 0) {
        const lons = coords.map((c) => c[0]);
        const lats = coords.map((c) => c[1]);
        m.fitBounds(
          [
            [Math.min(...lons), Math.min(...lats)],
            [Math.max(...lons), Math.max(...lats)],
          ],
          { padding: 40, maxZoom: 12, duration: 0 },
        );
      }
    };

    const run = () => {
      apply();
      m.once("idle", () => idle.current?.());
    };
    if (m.isStyleLoaded()) run();
    else m.once("load", run);
  }, [telemetry]);

  return (
    <div
      ref={container}
      className="map"
      role="region"
      aria-label={label}
    />
  );
}
