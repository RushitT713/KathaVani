import express from 'express'
import cors from 'cors'
import { config } from './config.js'
import { AppError, toErrorBody } from './lib/errors.js'
import { healthRouter } from './routes/health.js'
import { jobsRouter } from './routes/jobs.js'
import { filesRouter } from './routes/files.js'
import { projectsRouter } from './routes/projects.js'
import { settingsRouter } from './routes/settings.js'
import { castRouter } from './routes/cast.js'
import { storyboardRouter } from './routes/storyboard.js'
import { finalRouter } from './routes/final.js'
import { directorRouter } from './routes/director.js'

export function createApp() {
  const app = express()
  app.disable('x-powered-by')
  app.use(cors({ origin: config.CLIENT_ORIGIN }))
  app.use(express.json({ limit: '2mb' }))

  app.use('/api', healthRouter)
  app.use('/api', jobsRouter)
  app.use('/api', filesRouter)
  app.use('/api', projectsRouter)
  app.use('/api', settingsRouter)
  app.use('/api', castRouter)
  app.use('/api', storyboardRouter)
  app.use('/api', finalRouter)
  app.use('/api', directorRouter)

  app.use('/api', (req) => {
    throw new AppError(404, 'not_found', `No route ${req.method} ${req.originalUrl}`, 'Check the API path.')
  })

  // eslint-disable-next-line no-unused-vars
  app.use((err, _req, res, _next) => {
    const { status, body } = toErrorBody(err)
    if (status >= 500) console.error('[api]', err)
    res.status(status).json(body)
  })
  return app
}
