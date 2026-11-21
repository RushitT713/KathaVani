// Job type → handler(payload, ctx). Python job types are registered in worker/kv_worker/tasks/__init__.py.
import { devEcho } from './devEcho.js'

export const handlers = {
  'dev.echo': devEcho,
}
