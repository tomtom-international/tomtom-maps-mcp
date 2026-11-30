/*
 * Copyright (C) 2025 TomTom Navigation B.V.
 * Licensed under the Apache License, Version 2.0
 */

import type { CustomGeoJSONLayerSpec, CustomGeoJSONSourceSpec } from "@tomtom-org/maps-sdk/map";
import type { FeatureCollection } from "geojson";
import type { LayerSpecification } from "maplibre-gl";
import type { MapState as ServerMapState } from "../../../services/map/dynamicMapTypes";

/** The MapLibre layer types the dynamic map tool sends. */
export type LayerDefinition = Extract<
  LayerSpecification,
  { type: "circle" | "line" | "fill" | "symbol" }
>;

export type MapState = Omit<ServerMapState, "layers"> & { layers: LayerDefinition[] };

/** The app draws the polygon labels as HTML pills, which keep their pill shape. */
const POLYGON_LABELS_LAYER_ID = "polygon-labels";

/** What a `CustomGeoJSONModule` takes to draw a map state, keyed by source name. */
export interface ModuleSources {
  config: Record<string, CustomGeoJSONSourceSpec>;
  data: Record<string, FeatureCollection>;
}

/**
 * The map state's sources and their layers, in the order the server sent the layers.
 * A source with no layer left, or a layer whose source the state lacks, is dropped. The
 * layers lose their ids, which the module of an earlier map state still holds.
 */
export function moduleSources({
  sources,
  layers,
}: Pick<MapState, "sources" | "layers">): ModuleSources {
  const sourceData = new Map(Object.entries(sources));
  const config: Record<string, CustomGeoJSONSourceSpec> = {};
  const data: Record<string, FeatureCollection> = {};
  for (const layer of layers) {
    const source = sourceData.get(layer.source);
    if (layer.id === POLYGON_LABELS_LAYER_ID || !source) continue;
    config[layer.source] = {
      layers: [...(config[layer.source]?.layers ?? []), moduleLayer(layer)],
    };
    data[layer.source] = source.data;
  }
  return { config, data };
}

function moduleLayer({
  id: _id,
  source: _source,
  ...layer
}: LayerDefinition): CustomGeoJSONLayerSpec {
  return layer;
}
