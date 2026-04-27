# APS Remote File API

A lightweight read-only HTTP API for serving selected prediction output files.

## Requirements

- Node.js 18+

## Run

```bash
npm start
```

## Test

```bash
npm test
```

Default URL:

- `https://test.nas-sapaps.abb.com`

## Environment Variables

- `PORT`: server port (default: `8501`)
- `HOST`: bind host (default: `0.0.0.0`)
- `BASE_DIR`: source directory of files
  - default: `/dify/SAP_APS-main/predictions`
- `CORS_ORIGIN`: CORS origin (default: `*`)
- `API_KEY`: optional API key for protecting `/api/files` and `/api/files/:filename`
  - default: not set (authentication disabled)
- `API_KEY_HEADER`: request header name for API key (default: `x-api-key`)
- `ALLOWED_FILES`: comma-separated allowlist
  - default: `material_tpt_latest.csv,order_tpt_latest.csv,material_tpt_latest_summary.json`

## Endpoints

- `GET /health`
  - health info and whether `BASE_DIR` is reachable
- `GET /api/files`
  - list allowed files that currently exist
  - requires API key when `API_KEY` is set
- `GET /api/files/:filename`
  - read file content (only allowlisted CSV/JSON files)
  - requires API key when `API_KEY` is set

## Response Notes

- Errors are returned as JSON:
  - `error.code`
  - `error.message`
  - `error.requestId`
- When authentication is enabled and key is missing or invalid, API returns `401` with `UNAUTHORIZED`.
- Supported methods: `GET`, `OPTIONS`
- Path traversal is blocked by filename validation and safe path resolution.

## Example

```bash
curl https://test.nas-sapaps.abb.com/health
curl https://test.nas-sapaps.abb.com/api/files
curl https://test.nas-sapaps.abb.com/api/files/material_tpt_latest.csv
curl -H "x-api-key: your-key" https://test.nas-sapaps.abb.com/api/files
```
