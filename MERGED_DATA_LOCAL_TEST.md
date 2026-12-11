# Local test: dashboard on `merged_data`

`merged_data` (MongoDB, database `adastra`) = facebook_ad_reports + facebook_conversions +
provider fees, already blended. With `DATA_SOURCE=merged` the Facebook dashboards read it
instead of blending on every request. Without it (or `DATA_SOURCE=live`) nothing changes.

## Run
1. Copy your own `backend/src/config/settings.ts` and `backend/.env` into this folder
   (they hold the secrets and are not in this zip).
2. In `backend/.env` add:  `DATA_SOURCE=merged`
3. `npm install`
4. Check numbers + speed against the live blend:  `npm run merged:compare -w backend`
   (every line should say OK; each shows live ms vs merged ms)
5. `npm run dev`  → open http://localhost:5173 and compare with the live site
6. http://localhost:4000/api/health must show `"data_source": "merged"`

## Notes
- merged_data rebuilds by itself when rows are added/removed, a provider fee changes, or you
  save on the Ad groups / ED-GLP pages. After editing a row in place run `npm run merged:build -w backend`.
- The first request in merged mode rebuilds it once (a few seconds) to add indexes.
- Cached answers for merged mode are kept apart from live ones.
