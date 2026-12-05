import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { createApp } from './app.js'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const backendRoot = path.resolve(__dirname, '..')
const distDir = path.resolve(backendRoot, '..', 'myturn-app', 'dist')

const port = Number(process.env.PORT) || 3001
const app = createApp({
  dataDir: process.env.DATA_DIR || path.join(backendRoot, 'data'),
  uploadsDir: process.env.UPLOADS_DIR || path.join(backendRoot, 'uploads'),
  staticDir: distDir,
})

app.listen(port, '0.0.0.0', () => {
  console.log(`MyTurn backend listening on http://0.0.0.0:${port}`)
})
