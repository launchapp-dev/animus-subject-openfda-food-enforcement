# animus-subject-openfda-food-enforcement

Animus subject backend for openFDA food enforcement report records.

The plugin queries the openFDA food enforcement endpoint, maps recall enforcement records into Animus subjects, and supports local filtering by status, assignee, labels, and update time.

## Configuration

All settings are optional.

| Environment variable | Description |
| --- | --- |
| `OPENFDA_FOOD_ENFORCEMENT_SEARCH` | openFDA food enforcement search expression. Defaults to `product_description:cheese`. |
| `OPENFDA_FOOD_ENFORCEMENT_CLASSIFICATION` | Local recall classification filter applied after fetch. |
| `OPENFDA_FOOD_ENFORCEMENT_STATUS` | Local recall status filter applied after fetch. |
| `OPENFDA_FOOD_ENFORCEMENT_API_URL` | API base URL. Defaults to `https://api.fda.gov`. |
| `OPENFDA_FOOD_ENFORCEMENT_LOCAL_QUERY` | Local text query applied after fetch. |
| `OPENFDA_FOOD_ENFORCEMENT_LIMIT` | Maximum records to fetch, 1-1000. Defaults to `50`. |

## Development

```bash
npm ci
npm run typecheck
npm test
npm run build
npm run manifest
```

## Install

```bash
animus plugin install launchapp-dev/animus-subject-openfda-food-enforcement
```
