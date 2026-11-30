/*
 * Copyright (C) 2025 TomTom Navigation B.V.
 * Licensed under the Apache License, Version 2.0
 */

import type { BBox } from "@tomtom-org/maps-sdk/core";
import { type CustomGeoJSONSourceSpec, MAP_REGULAR_FONT } from "@tomtom-org/maps-sdk/map";
import type { Feature, FeatureCollection, GeoJsonProperties } from "geojson";
import type { ExpressionSpecification, FilterSpecification, LayerSpecification } from "maplibre-gl";
import type { DataVizParams } from "../../../schemas/dataViz/dataVizSchema";

export type LayerConfig = DataVizParams["layers"][number];

export interface VizData {
  geojson: FeatureCollection;
  layers: LayerConfig[];
  title?: string;
  bbox?: BBox | null;
}

/** One layer of a visualization, as a `CustomGeoJSONModule` source. */
export interface VizSource {
  /** Its source name in the module, unique within the visualization. */
  name: string;
  config: LayerConfig;
  spec: CustomGeoJSONSourceSpec;
  /** The layer's features as the data gave them. */
  data: FeatureCollection;
  /** Those features as the module shows them, each with its index as its id. */
  shown: FeatureCollection;
}

type Paint<Type extends LayerSpecification["type"]> = NonNullable<
  Extract<LayerSpecification, { type: Type }>["paint"]
>;

export const DEFAULT_COLOR_SCALE: [string, string] = ["#2196F3", "#F44336"];

const POINT_FILTER: FilterSpecification = [
  "any",
  ["==", ["geometry-type"], "Point"],
  ["==", ["geometry-type"], "MultiPoint"],
];

const LINE_FILTER: FilterSpecification = [
  "any",
  ["==", ["geometry-type"], "LineString"],
  ["==", ["geometry-type"], "MultiLineString"],
];

const POLYGON_FILTER: FilterSpecification = [
  "any",
  ["==", ["geometry-type"], "Polygon"],
  ["==", ["geometry-type"], "MultiPolygon"],
];

/** The visualization's layers that hold features once filtered, each as a source of its own. */
export function vizSources({ geojson, layers }: Pick<VizData, "geojson" | "layers">): VizSource[] {
  return layers.flatMap((config, index) => {
    const data = filterFeatures(geojson, config);
    if (data.features.length === 0) return [];
    const shown: FeatureCollection = {
      type: "FeatureCollection",
      features: data.features.map((feature, featureIndex) => ({ ...feature, id: featureIndex })),
    };
    return [
      { name: `${config.type}-${index}`, config, spec: sourceSpec(data, config), data, shown },
    ];
  });
}

/**
 * The properties the data gave a feature the module shows, found by the index its id holds. The
 * module copies that id into the properties, where a popup listing them all would show it, and an
 * id the data repeats could not tell two features apart.
 */
export function givenProperties(
  { features }: FeatureCollection,
  feature: Feature
): GeoJsonProperties {
  const given = typeof feature.id === "number" ? features[feature.id] : undefined;
  return given ? given.properties : feature.properties;
}

export function filterFeatures(fc: FeatureCollection, config: LayerConfig): FeatureCollection {
  if (!config.filter_property || !config.filter_values?.length) return fc;

  const prop = config.filter_property;
  const values = new Set(config.filter_values.map(String));

  return {
    type: "FeatureCollection",
    features: fc.features.filter((f) => {
      const val = f.properties?.[prop];
      return val !== undefined && values.has(String(val));
    }),
  };
}

export function computePropertyRange(
  fc: FeatureCollection,
  prop: string
): { min: number; max: number } | null {
  let min = Infinity;
  let max = -Infinity;
  let found = false;

  for (const f of fc.features) {
    const val = f.properties?.[prop];
    if (typeof val === "number" && Number.isFinite(val)) {
      found = true;
      if (val < min) min = val;
      if (val > max) max = val;
    }
  }

  return found ? { min, max } : null;
}

/** A linear ramp over `prop`'s range, or undefined where every feature holds one value or none. */
function ramp(
  data: FeatureCollection,
  prop: string | undefined,
  from: string | number,
  to: string | number
): ExpressionSpecification | undefined {
  const range = prop ? computePropertyRange(data, prop) : null;
  if (!prop || !range || range.min === range.max) return undefined;
  return ["interpolate", ["linear"], ["get", prop], range.min, from, range.max, to];
}

function sourceSpec(data: FeatureCollection, config: LayerConfig): CustomGeoJSONSourceSpec {
  const [minColor, maxColor] = config.color_scale ?? DEFAULT_COLOR_SCALE;

  switch (config.type) {
    case "markers": {
      const paint: Paint<"circle"> = {
        "circle-radius": ramp(data, config.size_property, 4, 20) ?? 6,
        "circle-color": ramp(data, config.color_property, minColor, maxColor) ?? "#3b82f6",
        "circle-stroke-width": 1,
        "circle-stroke-color": "#ffffff",
        "circle-opacity": 0.85,
      };
      return { layers: [{ type: "circle", filter: POINT_FILTER, paint }] };
    }

    case "heatmap": {
      const intensity = config.heatmap_intensity ?? 1;
      const paint: Paint<"heatmap"> = {
        "heatmap-intensity": ["interpolate", ["linear"], ["zoom"], 0, intensity, 9, intensity * 3],
        "heatmap-radius": ["interpolate", ["linear"], ["zoom"], 0, 15, 5, 20, 15, 30],
        "heatmap-opacity": ["interpolate", ["linear"], ["zoom"], 0, 0.8, 9, 0.6, 15, 0.3],
        "heatmap-color": [
          "interpolate",
          ["linear"],
          ["heatmap-density"],
          0,
          "rgba(0,0,255,0)",
          0.1,
          "royalblue",
          0.3,
          "cyan",
          0.5,
          "lime",
          0.7,
          "yellow",
          1,
          "red",
        ],
      };
      const weight = ramp(data, config.heatmap_weight, 0, 1);
      if (weight) paint["heatmap-weight"] = weight;
      return { layers: [{ type: "heatmap", paint }] };
    }

    case "clusters":
      return {
        cluster: { cluster: true, clusterMaxZoom: 14, clusterRadius: config.cluster_radius ?? 50 },
        layers: [
          {
            type: "circle",
            filter: ["has", "point_count"],
            paint: {
              "circle-color": [
                "step",
                ["get", "point_count"],
                "#51bbd6",
                10,
                "#f1f075",
                50,
                "#f28cb1",
                100,
                "#e55e5e",
              ],
              "circle-radius": ["step", ["get", "point_count"], 15, 10, 20, 50, 25, 100, 30],
              "circle-stroke-width": 2,
              "circle-stroke-color": "#ffffff",
            },
          },
          {
            type: "symbol",
            filter: ["has", "point_count"],
            layout: {
              "text-field": ["get", "point_count_abbreviated"],
              "text-font": [MAP_REGULAR_FONT],
              "text-size": 12,
            },
            paint: { "text-color": "#333333" },
          },
          {
            type: "circle",
            filter: ["!", ["has", "point_count"]],
            paint: {
              "circle-color": "#3b82f6",
              "circle-radius": 6,
              "circle-stroke-width": 1,
              "circle-stroke-color": "#ffffff",
            },
          },
        ],
      };

    case "line": {
      const paint: Paint<"line"> = {
        "line-color": ramp(data, config.color_property, minColor, maxColor) ?? "#3b82f6",
        "line-width": ramp(data, config.size_property, 1, 8) ?? config.line_width ?? 2,
        "line-opacity": 0.85,
      };
      return {
        layers: [
          {
            type: "line",
            filter: LINE_FILTER,
            layout: { "line-cap": "round", "line-join": "round" },
            paint,
          },
        ],
      };
    }

    case "fill":
      return polygonSpec(
        {
          "fill-color": ramp(data, config.color_property, minColor, maxColor) ?? "#3b82f6",
          "fill-opacity": config.fill_opacity ?? 0.7,
        },
        { width: 1, opacity: 0.6 }
      );

    case "choropleth":
      return polygonSpec(
        {
          "fill-color": ramp(data, config.color_property, minColor, maxColor) ?? minColor,
          "fill-opacity": config.fill_opacity ?? 0.7,
        },
        { width: 1.5, opacity: 0.7 }
      );
  }
}

function polygonSpec(
  fill: Paint<"fill">,
  outline: { width: number; opacity: number }
): CustomGeoJSONSourceSpec {
  return {
    layers: [
      { type: "fill", filter: POLYGON_FILTER, paint: fill },
      {
        type: "line",
        filter: POLYGON_FILTER,
        paint: {
          "line-color": "#374151",
          "line-width": outline.width,
          "line-opacity": outline.opacity,
        },
      },
    ],
  };
}
