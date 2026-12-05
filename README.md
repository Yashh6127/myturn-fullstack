---
title: MyTurn
emoji: 💸
colorFrom: indigo
colorTo: yellow
sdk: docker
app_port: 7860
pinned: false
---

# MyTurn

Full-stack group expense splitting app (`myturn-app` React/Vite frontend + `backend` Express/SQLite API).

## Run locally
```bash
npm --prefix myturn-app install
npm --prefix myturn-app run build
npm --prefix backend install
npm --prefix backend start
```
Open `http://localhost:3001`.
