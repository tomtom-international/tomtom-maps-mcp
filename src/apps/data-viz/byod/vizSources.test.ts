/*
 * Copyright (C) 2025 TomTom Navigation B.V.
 * Licensed under the Apache License, Version 2.0
 */

import { MAP_REGULAR_FONT } from "@tomtom-org/maps-sdk/map";
import type { Feature, FeatureCollection } from "geojson";
import { describe, expect, it } from "vitest";
import { givenProperties, type LayerConfig, vizSources } from "./vizSources";

const point = (lng: number, properties: Record<string, unknown>): Feature => ({
  type: "Feature",
  geometry: { type: "Point", coordinates: [lng, 52] },
  properties,
});

const STATIONS: FeatureCollection = {
  type: "FeatureCollection",
  features: [
    point(4.8, { name: "A", kind: "rail", riders: 10 }),
    point(4.9, { name: "B", kind: "bus", riders: 30 }),
    point(5.0, { name: "C", kind: "rail", riders: 20 }),
  ],
};

const sourcesFor = (...layers: LayerConfig[]) => vizSources({ geojson: STATIONS, layers });

describe("vizSources", () => {
  it("gives each layer a source of its own, named by its type and position", () => {
    const sources = sourcesFor({ type: "markers" }, { type: "heatmap" }, { type: "markers" });

    expect(sources.map(({ name }) => name)).toEqual(["markers-0", "heatmap-1", "markers-2"]);
  });

  it("filters a layer's features, and leaves out a layer none of them pass", () => {
    const sources = sourcesFor(
      { type: "markers", filter_property: "kind", filter_values: ["rail"] },
      { type: "markers", filter_property: "kind", filter_values: ["tram"] }
    );

    expect(sources).toHaveLength(1);
    expect(sources[0].data.features.map((feature) => feature.properties?.name)).toEqual(["A", "C"]);
  });

  it("ramps a marker's colour and size over its property's range", () => {
    const [{ spec }] = sourcesFor({
      type: "markers",
      color_property: "riders",
      color_scale: ["#000000", "#ffffff"],
      size_property: "riders",
    });
    const [layer] = spec.layers;

    expect(layer.type).toBe("circle");
    expect(layer.paint).toMatchObject({
      "circle-color": ["interpolate", ["linear"], ["get", "riders"], 10, "#000000", 30, "#ffffff"],
      "circle-radius": ["interpolate", ["linear"], ["get", "riders"], 10, 4, 30, 20],
    });
  });

  it("keeps the plain colour and width where the property holds one value", () => {
    const [{ spec }] = vizSources({
      geojson: { type: "FeatureCollection", features: [point(4.8, { riders: 5 })] },
      layers: [{ type: "line", color_property: "riders", line_width: 3 }],
    });

    expect(spec.layers[0].paint).toMatchObject({ "line-color": "#3b82f6", "line-width": 3 });
  });

  it("clusters the points of a cluster layer, labelling counts in the map's font", () => {
    const [{ spec }] = sourcesFor({ type: "clusters", cluster_radius: 80 });

    expect(spec.cluster).toEqual({ cluster: true, clusterMaxZoom: 14, clusterRadius: 80 });
    expect(spec.layers.map(({ type }) => type)).toEqual(["circle", "symbol", "circle"]);
    expect(spec.layers[1].layout).toMatchObject({ "text-font": [MAP_REGULAR_FONT] });
  });

  it("outlines fills and choropleths, filling a choropleth's flat range with the scale's start", () => {
    const [fill, choropleth] = sourcesFor(
      { type: "fill", fill_opacity: 0.4 },
      { type: "choropleth", color_property: "missing", color_scale: ["#111111", "#222222"] }
    );

    expect(fill.spec.layers.map(({ type }) => type)).toEqual(["fill", "line"]);
    expect(fill.spec.layers[0].paint).toMatchObject({ "fill-opacity": 0.4 });
    expect(choropleth.spec.layers[0].paint).toMatchObject({ "fill-color": "#111111" });
  });
});

describe("givenProperties", () => {
  // As the module shows a feature: its id copied into its properties
  const asShown = (feature: Feature): Feature => ({
    ...feature,
    properties: { ...feature.properties, id: feature.id },
  });

  it("shows each feature with its index as its id", () => {
    const [{ shown }] = sourcesFor({ type: "markers" });

    expect(shown.features.map(({ id }) => id)).toEqual([0, 1, 2]);
    expect(shown.features.map(({ properties }) => properties)).toEqual(
      STATIONS.features.map(({ properties }) => properties)
    );
  });

  it("reads the clicked feature's properties as the data gave them, without the module's id", () => {
    const [{ data, shown }] = sourcesFor({ type: "markers" });

    expect(givenProperties(data, asShown(shown.features[1]))).toEqual({
      name: "B",
      kind: "bus",
      riders: 30,
    });
  });

  it("tells apart two features the data gives the same id", () => {
    const [{ data, shown }] = vizSources({
      geojson: {
        type: "FeatureCollection",
        features: [
          point(4.8, { id: "NL", name: "North" }),
          point(4.9, { id: "NL", name: "South" }),
        ],
      },
      layers: [{ type: "markers" }],
    });

    expect(givenProperties(data, asShown(shown.features[1]))).toEqual({ id: "NL", name: "South" });
  });

  it("falls back to the clicked feature's properties when it has no index of the data's", () => {
    const [{ data }] = sourcesFor({ type: "markers" });
    const cluster: Feature = { ...point(6, { cluster: true, point_count: 4 }), id: "cluster-7" };

    expect(givenProperties(data, cluster)).toEqual({ cluster: true, point_count: 4 });
  });
});
