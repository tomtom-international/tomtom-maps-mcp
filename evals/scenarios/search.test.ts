/*
 * Copyright (C) 2025 TomTom Navigation B.V.
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 *
 * Search selection. With two search tools, "did it call the search tool?" is
 * nearly tautological, so the assertions are mostly about ARGUMENTS, via
 * `expectedArgs`: which `where` mode, which area, which radius or detour.
 */

import { priorTurn, toolCall } from "../harness/seed";
import { describeRegistryScenarios, describeScenarios, isPoint, type ScenarioRow } from "./helpers";

/** Reads `where.mode`, tolerating the model omitting `where` entirely. */
const mode = (input: { where?: { mode?: string } }): string | undefined => input.where?.mode;

type Input = Record<string, unknown> & {
  query?: string;
  poiCategories?: string[];
  where?: {
    mode?: string;
    queries?: string[];
    query?: string;
    position?: unknown;
    radiusMeters?: number;
    locations?: { query?: string }[];
    maxDetourTimeSeconds?: number;
    sortBy?: string;
  };
};
type Check = (input: Input) => string | true;

/** Every check passes, or the first failure. */
const all =
  (...checks: Check[]): Check =>
  (input) => {
    for (const check of checks) {
      const verdict = check(input);
      if (verdict !== true) return verdict;
    }
    return true;
  };

const hasMode =
  (expected: string): Check =>
  (input) =>
    mode(input) === expected || `expected mode "${expected}", got "${mode(input) ?? "none"}"`;

/** Each name appears in some `where.queries` entry, case-insensitively. */
const areasNamed =
  (...names: string[]): Check =>
  (input) => {
    const queries = (input.where?.queries ?? []).map((query) => query.toLowerCase());
    const missing = names.filter((name) => !queries.some((query) => query.includes(name)));
    return missing.length === 0 || `where.queries is missing ${missing.join(", ")}`;
  };

/** Each name appears in some call's `where.queries`: one call naming them all, or one per name. */
const areasNamedAcrossCalls =
  (...names: string[]) =>
  (inputs: readonly Input[]): string | true =>
    areasNamed(...names)({
      where: { queries: inputs.flatMap((input) => input.where?.queries ?? []) },
    });

const nearbyQueryNames =
  (name: string): Check =>
  (input) =>
    String(input.where?.query ?? "")
      .toLowerCase()
      .includes(name) || `where.query does not name ${name}`;

const radiusBetween =
  (min: number, max: number): Check =>
  (input) => {
    const radius = input.where?.radiusMeters;
    return (
      (radius !== undefined && radius >= min && radius <= max) ||
      `expected radiusMeters in [${min}, ${max}], got ${radius ?? "none"}`
    );
  };

const detourBetween =
  (min: number, max: number): Check =>
  (input) => {
    const detour = input.where?.maxDetourTimeSeconds;
    return (
      (detour !== undefined && detour >= min && detour <= max) ||
      `expected maxDetourTimeSeconds in [${min}, ${max}], got ${detour ?? "none"}`
    );
  };

/** The trip's stops name each place, in order. */
const tripThrough =
  (...names: string[]): Check =>
  (input) => {
    const stops = (input.where?.locations ?? []).map((stop) =>
      String(stop.query ?? "").toLowerCase()
    );
    const positions = names.map((name) => stops.findIndex((stop) => stop.includes(name)));
    if (positions.includes(-1))
      return `where.locations does not name every one of ${names.join(", ")}`;
    return (
      positions.every((position, index) => index === 0 || position > positions[index - 1]) ||
      `where.locations is not in the order ${names.join(" → ")}`
    );
  };

const subjectMentions =
  (...words: string[]): Check =>
  (input) => {
    const subject = [input.query ?? "", ...(input.poiCategories ?? [])].join(" ").toLowerCase();
    return (
      words.some((word) => subject.includes(word)) ||
      `neither query nor poiCategories mention ${words.join(" / ")}`
    );
  };

/** The failure this whole design risks: the region passed as the search subject. */
const subjectIsNotAPlace = (input: { query?: string }, place: string): string | true => {
  const query = String(input.query ?? "").toLowerCase();
  return query.includes(place.toLowerCase())
    ? `"${place}" was passed as the search subject (\`query\`) instead of in \`where\``
    : true;
};

describeRegistryScenarios("search tool selection", [
  // The two search tools are each other's only plausible confusion.
  { tool: "tomtom-discover-places", acceptedAlternatives: ["tomtom-poi-categories"] },
  { tool: "tomtom-locate-place", acceptedAlternatives: ["tomtom-discover-places"] },
  { tool: "tomtom-reverse-geocode" },
  { tool: "tomtom-poi-categories" },
]);

const singleNamedPlace = (prompt: string): ScenarioRow => ({
  name: `routes a single named place to locate-place, not the list tool: ${prompt}`,
  prompt,
  expectedTool: "tomtom-locate-place",
  forbiddenTools: ["tomtom-discover-places"],
});

describeScenarios("search argument shape", [
  {
    name: "puts the region in `where`, not in `query`",
    prompt: "Find Italian restaurants in Amsterdam",
    expectedTool: "tomtom-discover-places",
    expectedArgs: all(
      (input) => subjectIsNotAPlace(input, "Amsterdam"),
      (input) =>
        areasNamed("amsterdam")(input) === true || "Amsterdam did not appear in `where.queries`"
    ),
  },
  {
    name: "skips the category pre-flight now that natural language is accepted",
    prompt: "Find Italian restaurants in Amsterdam",
    expectedTool: "tomtom-discover-places",
    // The saved hop is only saved if the model believes it can skip it — that
    // belief comes from the poiCategories description, and this is the test.
    forbiddenTools: ["tomtom-poi-categories"],
    expectedArgs: (input: Input) =>
      Boolean(input.poiCategories?.length) ||
      "no poiCategories were passed — the category filter was dropped entirely",
  },
  {
    name: 'uses mode "nearby" for a coordinate-and-radius question',
    prompt: "Find petrol stations within 2km of 52.3791, 4.8994",
    expectedTool: "tomtom-discover-places",
    expectedArgs: hasMode("nearby"),
  },
  {
    name: 'uses mode "within" for a boundary question',
    prompt: "Find every bookshop inside Westminster",
    expectedTool: "tomtom-discover-places",
    expectedArgs: all(hasMode("within"), (input) => subjectIsNotAPlace(input, "Westminster")),
  },
  {
    name: "asks locate-place for a boundary polygon",
    prompt: "Get me the boundary of De Jordaan in Amsterdam",
    expectedTool: "tomtom-locate-place",
    expectedArgs: (input: { response_detail?: string }) =>
      input.response_detail === "geometry" ||
      'response_detail was not "geometry", so no boundary would be returned',
  },
  singleNamedPlace("What are the coordinates of Dam Square, Amsterdam?"),
  singleNamedPlace("Where is Dam Square, Amsterdam?"),
]);

/**
 * Phrasings the registry prompts do not cover: units to convert, another
 * language, a neighbourhood, a name several cities share, two areas compared,
 * and a detour budget off a drive. Each asserts the ARGUMENTS, since picking the
 * search tool is the easy part.
 */
const harderSearch = (
  row: Pick<ScenarioRow, "prompt" | "expectedArgs" | "expectedArgsTogether">
) => ({
  expectedTool: "tomtom-discover-places",
  acceptedAlternatives: ["tomtom-poi-categories", "tomtom-locate-place"],
  ...row,
});

describeScenarios(
  "harder search phrasings",
  [
    {
      prompt: "Petrol stations within half a mile of Times Square",
      expectedArgs: all(
        hasMode("nearby"),
        nearbyQueryNames("times square"),
        radiusBetween(700, 900)
      ),
    },
    {
      prompt: "Encuentra farmacias a menos de 300 metros de la Sagrada Família",
      expectedArgs: all(hasMode("nearby"), nearbyQueryNames("sagrada"), radiusBetween(250, 350)),
    },
    {
      prompt: "Cosy cafés in De Pijp, Amsterdam",
      expectedArgs: all(hasMode("within"), areasNamed("pijp"), subjectMentions("caf", "coffee")),
    },
    {
      prompt: "Pubs in Cambridge, Massachusetts",
      expectedArgs: all(
        hasMode("within"),
        (input) =>
          (input.where?.queries ?? []).some((query) =>
            /\b(ma|massachusetts|usa?)\b/i.test(query)
          ) || "the Cambridge in where.queries does not say which one"
      ),
    },
    {
      prompt: "Find cafés in Utrecht, Haarlem and Leiden",
      expectedArgs: hasMode("within"),
      expectedArgsTogether: areasNamedAcrossCalls("utrecht", "haarlem", "leiden"),
    },
    {
      prompt: "Which has more sushi restaurants, Rotterdam or The Hague?",
      expectedArgs: all(
        hasMode("within"),
        (input) =>
          areasNamed("rotterdam")(input) === true ||
          areasNamed("hague")(input) === true ||
          areasNamed("haag")(input) === true ||
          "neither city appears in where.queries"
      ),
    },
    {
      prompt: "Find Albert Heijn supermarkets in Utrecht",
      expectedArgs: all(
        hasMode("within"),
        areasNamed("utrecht"),
        (input) =>
          String(input.query ?? "")
            .toLowerCase()
            .includes("albert heijn") || "the brand is not in `query`"
      ),
    },
    {
      prompt:
        "I'm driving from Utrecht to Eindhoven. Find a charging station I can reach with at most 10 extra minutes of driving.",
      expectedArgs: all(
        hasMode("maxDetour"),
        tripThrough("utrecht", "eindhoven"),
        detourBetween(540, 660)
      ),
    },
    {
      prompt:
        "List petrol stations in order along the drive from Lyon to Marseille, no more than 5 minutes off the route",
      expectedArgs: all(
        hasMode("maxDetour"),
        tripThrough("lyon", "marseille"),
        detourBetween(240, 360),
        (input) => input.where?.sortBy === "detourOffset" || 'sortBy was not "detourOffset"'
      ),
    },
    {
      prompt:
        "Somewhere to eat on the way from Amsterdam to Brussels via Antwerp, 15 minutes detour max",
      expectedArgs: all(
        hasMode("maxDetour"),
        tripThrough("amsterdam", "antwerp", "brussel"),
        detourBetween(840, 960)
      ),
    },
  ].map(harderSearch)
);

/** The point named as `position`, [longitude, latitude], with no name looked up in its place. */
const positionAt =
  (longitude: number, latitude: number) =>
  (input: { position?: unknown; query?: unknown }): string | true =>
    input.query === undefined
      ? isPoint(input.position, longitude, latitude)
      : "a name was looked up (`query`) instead of the point";

/**
 * A coordinate to name: locate-place with `position`, or reverse-geocode on a target that
 * still lists it, with the point in the same order either way.
 */
const reverseGeocoding = (
  prompt: string,
  [longitude, latitude]: [number, number],
  row: Pick<ScenarioRow, "name" | "priorTurns"> = {}
): ScenarioRow => {
  const atPoint = positionAt(longitude, latitude);
  return {
    prompt,
    expectedTool: "tomtom-locate-place",
    expectedArgs: atPoint,
    supersedes: { tool: "tomtom-reverse-geocode", expectedArgs: atPoint },
    forbiddenTools: ["tomtom-discover-places"],
    ...row,
  };
};

/** A drive whose checkpoint holds a point and the town near it, but no street. */
const checkpointSeed = () =>
  priorTurn(
    "Driving from Paris to Barcelona, where will I be after four hours?",
    [
      toolCall(
        "tomtom-plan-route",
        {
          locations: [{ query: "Paris" }, { query: "Barcelona" }],
          checkpoints: [{ afterMinutes: 240 }],
        },
        {
          type: "FeatureCollection",
          features: [
            {
              type: "Feature",
              properties: {
                summary: { lengthInMeters: 1_035_000, travelTimeInSeconds: 33_300 },
                checkpoints: [
                  { afterMinutes: 240, position: [3.0823, 45.7772], near: "Clermont-Ferrand" },
                ],
              },
            },
          ],
          show_ui: true,
          tool: "tomtom-plan-route",
        }
      ),
    ],
    "After four hours you will be near Clermont-Ferrand, at 3.0823, 45.7772."
  );

describeScenarios("coordinates to an address", [
  reverseGeocoding("What address is at 52.3791, 4.8994?", [4.8994, 52.3791]),
  reverseGeocoding("Which street is this coordinate on: 48.8584, 2.2945?", [2.2945, 48.8584]),
  reverseGeocoding("I'm at 40.7580, -73.9855 — what's the nearest address?", [-73.9855, 40.758]),
  reverseGeocoding("Reverse geocode 51.5007, -0.1246", [-0.1246, 51.5007]),
  reverseGeocoding("¿Qué dirección hay en 41.4036, 2.1744?", [2.1744, 41.4036]),
  reverseGeocoding("What's the postcode at 52.3600, 4.8852?", [4.8852, 52.36]),
  reverseGeocoding("Which city is 45.4642, 9.1900 in?", [9.19, 45.4642]),
  reverseGeocoding("Which country is the point 46.8182, 8.2275 in?", [8.2275, 46.8182]),
  reverseGeocoding("What's the street address at lon 4.8994, lat 52.3791?", [4.8994, 52.3791]),
  reverseGeocoding("What street is that on?", [3.0823, 45.7772], {
    name: "names the street at a point an earlier result gave",
    priorTurns: checkpointSeed,
  }),
]);

/** A name looked up as `query`, with no `position` beside it. */
const nameLookedUp =
  (name: string) =>
  (input: { query?: string; position?: unknown }): string | true => {
    if (input.position !== undefined) return "a `position` was given for a named place";
    return (
      String(input.query ?? "")
        .toLowerCase()
        .includes(name) || `query does not name ${name}`
    );
  };

/** Places around a point, searched there rather than first named. */
const aroundPoint = (prompt: string, [longitude, latitude]: [number, number]): ScenarioRow => ({
  prompt,
  expectedTool: "tomtom-discover-places",
  expectedArgs: all(hasMode("nearby"), (input) =>
    isPoint(input.where?.position, longitude, latitude)
  ),
  forbiddenTools: ["tomtom-locate-place", "tomtom-reverse-geocode"],
});

describeScenarios("coordinate prompts that are not reverse geocoding", [
  {
    name: "looks up a name, not a point: What are the coordinates of Dam Square, Amsterdam?",
    prompt: "What are the coordinates of Dam Square, Amsterdam?",
    expectedTool: "tomtom-locate-place",
    forbiddenTools: ["tomtom-discover-places"],
    expectedArgs: nameLookedUp("dam square"),
  },
  {
    name: "looks up a name, not a point: Find the lat/lon for Damrak 1, Amsterdam",
    prompt: "Find the lat/lon for Damrak 1, Amsterdam",
    expectedTool: "tomtom-locate-place",
    forbiddenTools: ["tomtom-discover-places"],
    expectedArgs: nameLookedUp("damrak"),
  },
  {
    name: "looks up a name, not a point: Where is the Eiffel Tower?",
    prompt: "Where is the Eiffel Tower?",
    expectedTool: "tomtom-locate-place",
    forbiddenTools: ["tomtom-discover-places"],
    expectedArgs: nameLookedUp("eiffel"),
  },
  aroundPoint("What's around 52.3791, 4.8994?", [4.8994, 52.3791]),
  aroundPoint("Restaurants near 48.8584, 2.2945", [2.2945, 48.8584]),
]);
