# MyTurn Backend

Express + SQLite (`node:sqlite`) backend for the MyTurn group expense splitting app.

## Requirements
- Node.js 22.13+ (tested on Node 24.14.1)

## Run
```bash
cd backend
npm install
npm start       # http://localhost:3001
# or for auto-reload in dev:
npm run dev
```

In a second terminal, run the frontend (`myturn-app` proxies `/api` and `/uploads` to `http://localhost:3001`):
```bash
cd myturn-app
npm run dev     # http://localhost:5173
```

If you build the frontend (`cd myturn-app && npm run build`), the backend automatically serves `myturn-app/dist` on `http://localhost:3001`.

## Tests
```bash
cd backend
npm test
```

## Environment Variables
- `PORT` (default `3001`)
- `DATA_DIR` (default `./data`, stores `myturn.db` and `.jwt-secret`)
- `UPLOADS_DIR` (default `./uploads`, stores uploaded receipt images)
- `JWT_SECRET` (optional; auto-generated and persisted in `DATA_DIR/.jwt-secret` if omitted)

## Endpoints
- `GET /api/health`
- `POST /api/auth/signup`, `POST /api/auth/login`, `POST /api/auth/forgot`, `GET /api/auth/me`
- `GET /api/state`
- `PUT /api/account/current-group`, `PATCH /api/account/profile`, `PATCH /api/account/password`, `DELETE /api/account`
- `GET /api/groups`, `POST /api/groups`, `GET /api/groups/:id`, `PATCH /api/groups/:id`, `DELETE /api/groups/:id`
- `GET /api/groups/:id/invite`, `POST /api/groups/:id/join`, `POST /api/groups/:id/members`
- `POST /api/groups/:id/expenses`, `DELETE /api/groups/:id/expenses/:expenseId`
- `POST /api/groups/:id/settles`, `PATCH /api/groups/:id/settles/:settleId/confirm`
- `POST /api/notifications/read-all`
