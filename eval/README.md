# Scan evaluation

[scan.mjs](scan.mjs) checks how well receipt scanning reads real photos, including whether the service charge is reported separately from the items. It is a manual check, not part of CI, because it spends Gemini quota and uses private photos.

Put each photo in `eval/receipts/` (ignored by Git) with a JSON file of the same name:

```json
{ "itemCount": 3, "subtotalCents": 8980, "serviceCents": 898 }
```

Run it against local Wrangler (`pnpm exec wrangler dev`) or a deployment:

```sh
pnpm eval:scan                          # http://localhost:8787
pnpm eval:scan https://split.plu.nz
```

Photos are sent to Google Gemini, which may use them on the free tier. Crop or cover names and other personal details first.

Return to the [repository overview](../README.md).
