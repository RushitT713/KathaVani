// Job type → handler(payload, ctx). Python job types are registered in worker/kv_worker/tasks/__init__.py.
import { devEcho } from './devEcho.js'
import { runOcr, runCleanup } from '../../pipeline/source.js'
import { runAnalyse, runTreatments, runDraft } from '../../pipeline/screenplay.js'
import { runFix, runReviseNote } from '../../pipeline/screenplayFix.js'
import { runShotPlan } from '../../pipeline/shotplan.js'
import { runImageGenerate } from '../../pipeline/images.js'
import { runImageExport, runImageImport } from '../../pipeline/imageExchange.js'
import { runAudition } from '../../pipeline/voice.js'
import { runVoiceLine } from '../../pipeline/voiceLines.js'
import { runVoiceGroup } from '../../pipeline/voiceGroups.js'
import { runDirector, runDirectorRevise } from '../../pipeline/director.js'
import { runVoiceAlign, runVoiceRetry, runVoiceSpeaker } from '../../pipeline/voicesV2.js'

export const handlers = {
  'dev.echo': devEcho,
  'source.ocr': runOcr,
  'source.cleanup': runCleanup,
  'screenplay.analyse': runAnalyse,
  'screenplay.treatments': runTreatments,
  'screenplay.draft': runDraft,
  'screenplay.fix': runFix,
  'screenplay.revise': runReviseNote,
  'shotplan.generate': runShotPlan,
  'image.generate': (payload, ctx) => runImageGenerate(payload, ctx),
  'image.export': (payload, ctx) => runImageExport(payload, ctx),
  'image.import': (payload, ctx) => runImageImport(payload, ctx),
  'voice.audition': (payload, ctx) => runAudition(payload, ctx),
  'voice.line': (payload, ctx) => runVoiceLine(payload, ctx),
  'voice.group': (payload, ctx) => runVoiceGroup(payload, ctx),
  'director.generate': (payload, ctx) => runDirector(payload, ctx),
  'director.revise': (payload, ctx) => runDirectorRevise(payload, ctx),
  'voice.speaker': (payload, ctx) => runVoiceSpeaker(payload, ctx),
  'voice.align': (payload, ctx) => runVoiceAlign(payload, ctx),
  'voice.retry': (payload, ctx) => runVoiceRetry(payload, ctx),
}
