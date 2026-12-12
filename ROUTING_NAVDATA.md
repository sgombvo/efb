# FlightDeck v30 — structured navigation data

This version intentionally does not generate airway routes from nearby chart labels. No operational navdata is included in this repository. Import a JSON dataset derived from an authorized, current source. The UI requires SID and STAR IDs for the selected runways and a cruise FL. It does not implement IFPS validation, current RAD/CDR/FUA/NOTAM processing, free-route DCT availability, wind optimization or aircraft capability checks. Do not use for operational navigation. Older routes are retained, but not drawn as current computed routes. Plate PDFs remain untouched and available in the Library.

## Import schema `flightdeck-navdata/1`

Top level: `schema`, `airac` (four digits), `source`, `points`, `airways`, `procedures`. Optional `validFrom` and `validTo` metadata. AIRAC and source are user-provided, not independently verified.

- points: `{id, ident, lat, lon, kind, airport?}`; ID must be unique and references must use the ID, not the ident. Coordinates decimal WGS84.
- airways: `{from, to, airway, direction, minFL, maxFL, availability, meaFL?, parity?, allowedFL?}`. F=from to to, B=to to from, N=both. Availability OPEN/CLOSED/CONDITIONAL; only OPEN enters search. FL fields are integers in hundreds of feet, representing allowed levels; MEA is separate. Use separate directed entries when restrictions differ by direction. Parity ANY/ODD/EVEN only if explicitly applicable; allowedFL may list exact authorized levels. Preserve the published segments; do not make edges between non-consecutive fixes.
- procedures: `{id, airport, kind, name, runway, transition?, start, legs}`. Kind SID/STAR, runway e.g. 30 or 04L. `start` and each leg `to` reference a point ID. Each leg `{to,type,geometry?,distanceNm?,courseTrue?}`. Geometry is an ordered array of `{lat,lon}` from the source, including both endpoints. TF/DF may omit geometry; other leg types need explicit geometry with fixed endpoints. Unsupported/unresolved legs are not routed. Never invent a path for a heading/altitude/vector leg. If a STAR ends at an IAF, the route ends there; approach not fabricated. Use separate variants for runway/transition combinations. The complete SID endpoint must equal the first airway node and the complete STAR start must equal the last airway node.

Recommended source: current AIP ENR 3 segments, ENR 4 waypoint/navaid data, and instrument procedure coding tables / licensed digital navdata. Import format is normalized JSON, not direct ARINC 424 or X-Plane file decoding. Local storage uses separate IndexedDB database FlightDeckRoutingV1.

## Regression checks

`node routing-selftest.js` runs synthetic fixtures for directed edges, level limits, conditional/closed exclusions, exact boundary joins, local terminal fixes, curved geometry and rejection of missing data. No actual airport routing or operational validation is asserted.
