# CDSE-TSBROWSER

A browser-based interface for viewing and labelling satellite time-series. The primary use-case is sharing a URL with a user so they can open the app, connect with their own CDSE credentials, and view a time-series at a pre-specified location and date range alongside any existing labels.

The app runs entirely in the browser (no backend, apart from the optional login proxy described under CDSE Authentication). It uses **Vue 3** + **Vite** for the frontend framework and build tooling, **dockview** for the panel layout, and fetches satellite data from the **Copernicus Dataspace Ecosystem (CDSE)** using credentials provided by the user.

---

## URL Schema

The URL holds the **state of what you are looking at**, so sharing an interpretation is as easy as pasting the URL to a colleague. It always carries the view and the labels of the current sample. The campaign itself comes from one place only: the GitHub file named by `gh`, or, for a campaign that isn't on GitHub, the definition embedded as `schema`.

All parameter names are lowercase. Scalar fields are plain query parameters. Structured fields are URL-encoded JSON (not base64) so they remain inspectable in browser DevTools. JSON keys within structured fields use camelCase.

**Parameters:**

| Param | Type | Description |
|-------|------|-------------|
| `lon` | float | Longitude of the current sample point |
| `lat` | float | Latitude of the current sample point |
| `start` | date | Time-series start date (YYYY-MM-DD) |
| `end` | date | Time-series end date (YYYY-MM-DD) |
| `selected` | date | Currently selected date |
| `sample` | JSON | Per-sample observation data (sample_id, flags, field values) |
| `gh` | string | GitHub campaign file, as `owner/repo[@ref]:path` |
| `schema` | JSON | Labelling schema, fully embedded. Only without `gh` |

`start` and `end` are always top-level params — both for single-sample and campaign URLs. The campaign's date range is expressed via the same params.

### `schema` object

| Field | Type | Description |
|-------|------|-------------|
| `campaign` | string | OPTIONAL: Name of the labelling campaign |
| `flagLabels` | dict | Key: Flag code, Value: Human-readable label |
| `fields` | array | OPTIONAL: Ordered field definitions for the labelling form |

`schema` is present when there are flag labels or a campaign is active, unless the campaign comes from GitHub: then the file defines it and the URL only has `gh`. Older links with both still work; their `schema` is only used when the file can't be loaded and there is no local copy.

### `sample` object

| Field | Type | Description |
|-------|------|-------------|
| `sample_id` | string | OPTIONAL: ID of this sample point |
| `flags` | dict | Key: Date (YYYY-MM-DD), Value: Flag code |
| *(other field keys)* | value | Values for fields defined in `schema.fields` |

`sample` mirrors GeoJSON feature properties: `flags` plus any named field values. It is omitted when there is no observation data.

### Sharing workflow

1. **User A** is labelling a campaign sample and is uncertain. They copy the URL, which contains the view, `sample` (current form values and flags) and `gh` or `schema`.
2. **User B** opens the URL.
   - With `gh`, the campaign is loaded from GitHub. If that fails, see below.
   - With `schema`, the stored campaign of that name is opened if its definition is the same (dates aside). Otherwise the link's definition is shown **read-only**: nothing can be saved, and nothing is stored.
3. User B edits the form, copies the new URL, sends it back.
4. **User A** opens the returned URL. The link's labels are shown as the draft for that sample. They hit Save & Next to commit.

**Key rules:**
- URL state takes precedence over IDB state for the current sample's draft (flags + field values).
- IDB is the authoritative store for committed records (post Save & Next).
- A link's definition is never mixed with a stored campaign, nor stored itself.

### Campaigns on GitHub

Opening one, from a link or in the toolbar, always loads it from GitHub. If that fails, a warning stays at the top until a load succeeds or the campaign is closed. It names the reason and the age of the local copy shown instead, and offers to retry or connect a token. Without a local copy only the link's contents are shown, read-only.

Loading keeps what was changed here since the last sync, and takes everything else from the file:
- **Labels**: a local record that still equals the one in the last loaded file was not edited, so the file's wins.
- **Definition** (form, flags, dates): kept if it differs from the one last seen on GitHub. The sync dialog points this out, since pushing replaces GitHub's.
- **Added points** that aren't in the file yet: kept, unless the file has one at the same coordinate by now. If it uses the same ID for another point, ours gets a new one and its labels move along.

---

## Architecture

The app is plugin-based. Each plugin instance occupies its own dockview panel. Plugins read from and write to a shared global state store (Pinia). The layout is managed by dockview and persisted in `localStorage` as a JSON snapshot. Layout presets are defined as JSON files in `src/layout/json/` and selectable from the `Layout` menu. Panels a saved layout has but this version doesn't are dropped when it is restored (`src/layout/migrate.ts`).

### Global State

```
coordinate:    [lon: float, lat: float]
selectedDate:  date | null
startDate:     date
endDate:       date
flags:         { [date: string]: string }     ← current draft flags for this sample
flagLabels:    { [value: string]: string }    ← driven from active schema
sampleMeta:    { [key: string]: unknown }     ← current draft form values for this sample
```

`flagLabels` is always driven from `campaignStore.schema.flagLabels` when a campaign is active. It is watched reactively in `App.vue` so all components stay in sync without manual propagation.

`flags` and `sampleMeta` are **draft state**: they reflect the in-progress edit for the current sample. They are written to IDB only when the user hits Save & Next.

### Campaign Store

```
schema:          CampaignParams | null    ← active schema (from GitHub, IDB or a link)
features:        CampaignFeature[]        ← all sample points (from IDB)
added:           CampaignFeature[]        ← those of them that aren't in the campaign's file yet
sampleRecords:   Record<string, SampleRecord>  ← committed records (from IDB)
readOnly:        boolean                  ← definition only comes from a link; nothing can be saved
```

`readOnly` is checked by the labelling store to gate Save & Next.

### Initialisation Order (main.ts)

```
1. Install Pinia
2. Resume a CDSE login session (proxy cookie), else load persisted auth credentials → fetch token
3. Parse URL
4. If gh present: githubStore.openLink()
   → loads the file; on failure the local copy, or only the link's contents, plus a warning
   Else if schema.campaign present: campaignStore.openFromLink()
   → the stored campaign if its definition is the same, else the link's, read-only
   → a stored campaign that has a GitHub source is then brought up to date
5. app.mount()
6. App.vue setup: restore coordinate, dates, flags, meta from URL
7. App.vue watchEffect: sync all state → URL on every change
```

### CDSE Authentication

Two ways to get a token, at most one active at a time (`services/auth.ts`; `getValidToken()` serves both and renews on demand, one renewal shared by all callers):

**Log in with CDSE** (only in builds with `VITE_AUTH_PROXY`, i.e. the Cloudflare deployment): OAuth device flow + PKCE with CDSE's default openEO client (`services/cdseLogin.ts`). Its tokens are accepted by the Statistical and Configuration APIs. CDSE's Keycloak rejects browser origins it doesn't know, so the page talks to a same-origin proxy (`worker/auth-proxy.ts`, routes under `/cdse-auth/`). The page only holds the access token (8 h, in memory); the refresh token stays in an HttpOnly cookie that only the proxy reads, and the readable `tsb_li` cookie marks a session to resume on load.

**OAuth2 client credentials** (client ID + client secret; the only option in static builds, a fallback otherwise). Entered via the **Log in** button in the toolbar. Two storage modes are offered:
- **Session only** (default): stored in memory, lost on tab close.
- **Remember me**: stored in `localStorage` under a fixed key. Retrieved on next load and used to auto-fetch a token.

Credentials are never serialised into the URL. All CDSE Sentinel Hub and Esri Wayback APIs support CORS from any origin.

---

## Toolbar

The toolbar is intentionally minimal. Coordinates and date range are configured via the URL rather than UI inputs.

**Contents (left to right):**
- App title, linking back to the start page
- A menu bar in the style of desktop programs (`components/ToolbarMenu.vue`): once one menu is open, pointing at the other opens it instead; arrow keys move between entries and menus, Esc closes.
  - **`Campaign`** — new, open, recent campaigns, add points, edit, GitHub, download, remove, close
  - **`Layout`** — the presets and saved layouts (the one last applied is checked), save the current layout under a name (an existing name is replaced), delete the saved one in use, and add a panel of any registered plugin
  - **`View`** — theme: same as the system, light or dark
  - **`Help`** — keyboard shortcuts (also `?`), start page
- The open campaign's name and whether it is in sync
- **`Log in`** button — opens the login dialog; **`Log out`** while logged in (either way), with the account in its tooltip

---

## Start Page and Campaign Dialogs

The start page (`views/HomeView.vue`) shows when the URL names neither a point nor a campaign. It serves both uses: continuing, creating or opening a campaign, and exploring a single point. Leaving it doesn't reload the page, so tokens that are only kept in memory survive; it adds a history entry, so Back returns to it.

Continuing a campaign opens the last sample if it is still to do, otherwise the next one in the queue, otherwise the first one still to do.

Managing campaigns happens in dialogs (`components/campaign/`), which work on the start page as well as over the panels. `stores/ui.ts` says which one is open, and `composables/useCampaignActions.ts` has the actions they share with the menu. All that leave a campaign save the current draft first.

Templates for new campaigns are JSON files in `src/campaigns/templates/`.

Names identify campaigns, so creating or renaming one fails if the name is taken. One synced with GitHub can't be renamed, because its file determines the name. Points can be added but not removed.

---

## Plugin System

Plugins are registered in `src/plugins/registry.ts`. Each entry describes a panel type:

```ts
interface PanelPlugin {
  id: string          // Vue component name, e.g. 'timeSeriesPanel'
  name: string        // display name shown under Layout ▸ Add panel
  singleton: boolean  // if true, only one instance may be open at a time
  defaultTitle: string
  defaultParams?: Record<string, unknown>
}
```

Plugins are registered globally as Vue components so that dockview can resolve them by name. Per-plugin configuration is serialised into the dockview layout snapshot and restored on page reload.

---

## Data Architecture

### Raw Band Cache

The Sentinel Hub Statistical API is queried for raw Sentinel-2 band means (B02, B03, B04, B05, B06, B07, B08, B8A, B11, B12, SCL) rather than pre-computed indices. Results are cached in `localStorage` keyed by (lon, lat, date range, collection). The date range is split into 6-month chunks fetched concurrently.

Spectral indices (NDVI, NDMI, etc.) are computed client-side from the cached raw bands. Toggling cloud masking or switching index does not require a network round-trip.

Cloud masking is applied client-side: dates where `SCL ∉ {2, 4, 5, 6}` are excluded.

Multiple plugin instances requesting the same location share a single in-flight fetch promise, preventing duplicate concurrent requests.

### Data Sources

A data source defines a named combination of a CDSE collection and a client-side compute function applied to the raw band cache.

| Name | Collection | Index |
|------|------------|-------|
| S2 NDVI | sentinel-2-l2a | (B08−B04)/(B08+B04) |
| S2 NDMI | sentinel-2-l2a | (B08−B11)/(B08+B11) |

Data sources are defined in `src/config/datasources.ts`.

---

## Plugins

### Time Series Plot *(implemented)*

Fetches and displays a spectral index time-series at the selected coordinate.

**Per-instance configuration:** data source, cloud masking on/off, Y-axis limits.

**Reads:** `coordinate`, `startDate`, `endDate`, `selectedDate`, `flags`, `flagLabels`.

**Writes:** `selectedDate` (on point click).

**Interactions:** clicking a data point sets `selectedDate`. Flags rendered as vertical dashed lines coloured by value using a stable palette from `flagLabels`.

---

### Flag Editor *(implemented)*

Singleton panel. Two sections: the selected date (assign/remove a flag from the `flagLabels` vocabulary) and a scrollable list of all flagged dates.

**Reads/Writes:** `selectedDate`, `flags`, `flagLabels`.

---

### Sentinel Hub Map *(implemented)*

Leaflet map showing a Sentinel Hub WMS tile layer for the selected date. A WMS instance is created automatically via the Sentinel Hub Configuration API on first use and cached in `localStorage`.

**Per-instance configuration:** layer (True Color / False Color).

**Reads:** `coordinate`, `selectedDate`.

---

### Esri Wayback Imagery *(implemented)*

Leaflet map showing historical very-high-resolution Esri World Imagery tiles. Detects all Wayback releases with local changes at the current coordinate via the Wayback tilemap API. Acquisition dates are fetched from the Esri metadata service and cached in `localStorage`. Duplicate acquisition dates are removed; the list is sorted newest-first.

**Reads:** `coordinate`.

---

### Campaign Map *(implemented)*

Leaflet map showing all sample points of the active labelling campaign as markers. Clicking a marker sets `coordinate` to that point. Markers are coloured by labelling status (unlabelled / complete).

The **Save & Next** button saves the current draft (`flags` + `sampleMeta`) to IDB and navigates to the next unlabelled sample. Save & Next is blocked when:
- `readOnly` is true (the campaign only comes from a link)
- Required fields are missing

---

### Labelling Form *(implemented)*

Dynamically generated form rendered from the active schema's `fields`. Displays and edits per-sample draft values (`sampleMeta` + `flags`) for the currently selected coordinate. Fields with `session_persistent: true` are pre-filled from the previous sample's saved value.

---

## Labelling Campaigns

### GeoJSON Format

The campaign is stored as a GeoJSON `FeatureCollection`. A custom top-level key `campaign` holds all metadata:

```json
{
  "type": "FeatureCollection",
  "campaign": {
    "name": "Forest Disturbance 2020",
    "startDate": "2017-01-01",
    "endDate": "2023-12-31",
    "flagLabels": {
      "1": "disturbance",
      "2": "recovery"
    },
    "fields": [
      { "key": "sample_id",   "label": "Sample ID",   "type": "display",  "required": true,  "session_persistent": false },
      { "key": "confidence",  "label": "Confidence",  "type": "select",   "options": ["High", "Medium", "Low"], "required": true,  "session_persistent": false },
      { "key": "comment",     "label": "Comment",     "type": "text",     "required": false, "session_persistent": false },
      { "key": "interpreter", "label": "Interpreter", "type": "text",     "required": false, "session_persistent": true }
    ]
  },
  "features": [
    {
      "type": "Feature",
      "geometry": { "type": "Point", "coordinates": [11.146429, 48.920711] },
      "properties": {
        "sample_id": "plot_001",
        "flags": { "2020-07-13": "1" },
        "confidence": "High",
        "comment": "clear disturbance signal",
        "interpreter": "jdoe"
      }
    }
  ]
}
```

### Field Types

| Type | UI element | Notes |
|------|-----------|-------|
| `display` | read-only text | shows the property value for context; not editable |
| `text` | `<input type="text">` | free-form string |
| `select` | `<select>` | value must be one of `options` |

`session_persistent: true` fields are pre-filled from the previous sample's value so the user doesn't have to re-enter them for every point.

### Minimal Input GeoJSON

A new campaign can be started from a plain GeoJSON containing only point geometries and a `sample_id` property:

```json
{
  "type": "FeatureCollection",
  "features": [
    {
      "type": "Feature",
      "geometry": { "type": "Point", "coordinates": [11.146429, 48.920711] },
      "properties": { "sample_id": "plot_001" }
    }
  ]
}
```

### IDB Storage

Campaign data is stored in IndexedDB across six object stores:

| Store | Key | Value |
|-------|-----|-------|
| `campaign-schemas` | campaign name | `CampaignParams` |
| `campaign-features` | campaign name | `CampaignFeature[]` |
| `campaign-records` | campaign name | `Record<sample_id, SampleRecord>` |
| `campaign-sources` | campaign name | `StoredSource`: GitHub file, when it was last synced, and its definition then |
| `campaign-added` | campaign name | `CampaignFeature[]`: points added here that aren't in the file yet |
| `campaign-meta` | campaign name | `CampaignMeta`: when it was last used, the last sample and the progress |

Schema and features are written when a campaign is loaded. For one on GitHub, the features are those of the last synced file, which is how local edits are told apart. Records are written on every Save & Next. Records are never stored in the URL — only the current draft for the selected sample is URL-encoded.

---

## Layout Presets

Layout presets are JSON files in `src/layout/json/`. Each file is a raw dockview `toJSON()` snapshot with an optional top-level `"name"` field. The file `default.json` is used as the fallback layout. Additional presets appear in the `Layout` menu. Users can save a layout by exporting from the browser console (`copy(JSON.stringify(window.__dockview.toJSON(), null, 2))`) and adding the file to the directory.
