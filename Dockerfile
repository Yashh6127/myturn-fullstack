FROM node:24-slim

WORKDIR /app

# Build frontend
COPY myturn-app/package*.json ./myturn-app/
RUN npm --prefix myturn-app install
COPY myturn-app ./myturn-app
RUN npm --prefix myturn-app run build

# Install backend production dependencies
COPY backend/package*.json ./backend/
RUN npm --prefix backend install --omit=dev
COPY backend ./backend

# Ensure writable directories for SQLite and receipt uploads (HF Spaces runs as non-root uid 1000)
RUN mkdir -p /app/data /app/uploads && chmod -R 777 /app/data /app/uploads

ENV NODE_ENV=production
ENV PORT=7860
ENV DATA_DIR=/app/data
ENV UPLOADS_DIR=/app/uploads

EXPOSE 7860

CMD ["node", "backend/src/server.js"]
