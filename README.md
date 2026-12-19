# LEGO Inventory & BrickLink Price Tracker

Personal inventory app for Jack Grant-Walls in Toronto. Prices are tracked in Canadian dollars (CA$).

## Features

- **Owned** and **Wishlist** views for LEGO sets and minifigures
- Canadian BrickLink seller links, price guide links, and catalog links
- Server-side BrickLink lookup for set/minifig details and lowest Canadian seller prices
- Manual price entry when a live check is blocked
- Optional LEGO.com/ca retail price comparison, including original retail for retired sets
- Search, filters, sorting, dashboard totals, JSON/CSV import and export
- PostgreSQL when `DATABASE_URL` is set, with SQLite as the automatic local fallback

## Run locally

```bash
npm install
npm start
```

The app listens on `0.0.0.0` and uses `PORT` when set, otherwise [http://127.0.0.1:3847](http://127.0.0.1:3847).

Without `DATABASE_URL`, inventory is stored in `data/inventory.db`.

```bash
npm test
```

## Deploy on Render

This repo includes a `render.yaml` Blueprint for a free Node web service and a free Render PostgreSQL database.

1. Create a new Blueprint in Render from this repository.
2. Render provisions the web service and Postgres, then injects `DATABASE_URL`.
3. On first boot the app creates tables and seeds LEGO 21306 Yellow Submarine if the wishlist and owned tables are empty.

Health checks use `/health`.

## Notes

- Set numbers without a suffix are stored as `21306-1`. Minifigure IDs such as `idea025` are left unchanged.
- BrickLink or LEGO.com/ca may block automated lookups. The app never invents prices; enter a verified value manually if a check is blocked.
- Preloaded wishlist item: LEGO 21306 Yellow Submarine, with the Dec 7, 2026 Canadian BrickLink baseline and the verified original LEGO.com/ca retail price of CA$69.99.
