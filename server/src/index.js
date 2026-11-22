import { config, keysPresent } from './config.js'
import { connectDb, disconnectDb } from './db.js'
import { createApp } from './app.js'
import { createNodeRunner } from './jobs/runner.js'
import { ensureSeed } from './lib/seed.js'

async function main() {
  const conn = await connectDb()
  console.log(`[server] mongo connected (${conn.name})`)
  const { preset } = await ensureSeed()
  console.log(`[server] style preset: ${preset.name}`)

  const keys = keysPresent()
  console.log(`[server] keys present: gemini=${keys.gemini} cloudflare=${keys.cloudflare} sarvam=${keys.sarvam}`)

  const server = createApp().listen(config.PORT, '127.0.0.1', () => console.log(`[server] listening on http://127.0.0.1:${config.PORT}`))
  const runner = createNodeRunner()
  await runner.start()

  const shutdown = async () => {
    console.log('[server] shutting down')
    server.close()
    await runner.stop()
    await disconnectDb()
    process.exit(0)
  }
  process.on('SIGINT', shutdown)
  process.on('SIGTERM', shutdown)
}

main().catch((err) => {
  console.error('[server] failed to start:', err.message)
  if (/ECONNREFUSED|server selection/i.test(err.message)) console.error('[server] Is the MongoDB service running?')
  process.exit(1)
})
