// Job type → handler(payload, ctx). Python job types are registered in worker/kv_worker/tasks/__init__.py.
import { devEcho } from './devEcho.js'
import { runOcr, runCleanup } from '../../pipeline/source.js'
import { runAnalyse, runTreatments, runDraft } from '../../pipeline/screenplay.js'

export const handlers = {
  'dev.echo': devEcho,
  'source.ocr': runOcr,
  'source.cleanup': runCleanup,
  'screenplay.analyse': runAnalyse,
  'screenplay.treatments': runTreatments,
  'screenplay.draft': runDraft,
}
