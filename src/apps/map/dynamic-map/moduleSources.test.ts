/*
 * Copyright (C) 2025 TomTom Navigation B.V.
 * Licensed under the Apache License, Version 2.0
 */

import { describe, expect, it } from "vitest";
import { renderDynamicMap } from "../../../services/map/dynamicMapService";
import { type MapState, moduleSources } from "./moduleSources";

/** The map state the server sends for a marker, a drawn path and an area, all labelled. */
async function serverMapState(): Promise<MapState> {
  const { mapState } = await renderDynamicMap({
    markers: [{ lat: 52.374, lon: 4.8897, label: "Amsterdam" }],
    routes: [
      {
        points: [
          { lat: 52.09, lon: 5.12 },
          { lat: 52.08, lon: 5.13 },
        ],
        name: "Direct",
      },
    ],
    polygons: [{ type: "circle", center: { lat: 52.3, lon: 4.8 }, radius: 500, label: "Zone" }],
    showLabels: true,
  });
  // The app reads the layers as the MapLibre specs they are
  return mapState as unknown as MapState;
}

describe("moduleSources", () => {
  it("keeps the server's layers per source, in the order it sent them", async () => {
    const state = await serverMapState();
    const { config } = moduleSources(state);

    expect(Object.keys(config)).toEqual(["polygons", "routes", "routeLabels", "markers"]);
    for (const [name, { layers }] of Object.entries(config)) {
      const sent = state.layers.filter((layer) => layer.source === name);
      expect(layers.map((layer) => layer.type)).toEqual(sent.map((layer) => layer.type));
    }
  });

  it("drops the ids and sources the module assigns itself", async () => {
    const { config } = moduleSources(await serverMapState());

    for (const layer of Object.values(config).flatMap((source) => source.layers)) {
      expect(layer).not.toHaveProperty("id");
      expect(layer).not.toHaveProperty("source");
    }
  });

  it("leaves the polygon labels to the HTML pills, and their source with them", async () => {
    const state = await serverMapState();
    expect(state.layers.some((layer) => layer.id === "polygon-labels")).toBe(true);

    const { config, data } = moduleSources(state);

    expect(config).not.toHaveProperty("polygonCenters");
    expect(data).not.toHaveProperty("polygonCenters");
  });

  it("pairs each source it keeps with that source's features", async () => {
    const state = await serverMapState();
    const { data } = moduleSources(state);

    expect(data).toEqual({
      polygons: state.sources.polygons?.data,
      routes: state.sources.routes?.data,
      routeLabels: state.sources.routeLabels?.data,
      markers: state.sources.markers?.data,
    });
  });

  it("skips a layer whose source the state lacks", () => {
    const { config, data } = moduleSources({
      sources: {},
      layers: [{ id: "route-layer", type: "line", source: "routes", paint: {} }],
    });

    expect(config).toEqual({});
    expect(data).toEqual({});
  });
});
