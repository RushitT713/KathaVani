// S1b spike — style swatch + split style block + identity ref + checklist judge. Klein 4B only.
// Run from repo root (after prep.py):
//   node scripts/spikes/s1b/generate.mjs --judge-only   # re-judge S1 only (0 neurons)
//   node scripts/spikes/s1b/generate.mjs                # re-judge S1, then generate S1b
// Resume-safe: items already in storage/spikes/s1b/manifest.json (and rejudge-s1.json) are skipped.
import path from 'node:path'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { sharp, ROOT } from '../server-deps.mjs'
import { connectDb, disconnectDb } from '../../../server/src/db.js'
import { config, keysPresent } from '../../../server/src/config.js'
import { generateImage, estimateNeurons } from '../../../server/src/providers/cloudflare.js'
import { generateJson } from '../../../server/src/providers/gemini.js'
import { loadPrompt, renderPrompt } from '../../../server/src/lib/template.js'
import { spikeDir } from '../../../server/src/lib/files.js'
import { JudgeChecklistSchema, checklistFailures, checklistScore } from '../../../server/src/lib/schemas/judgeOrnamental.js'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const OUT = spikeDir('s1b')
const S1 = spikeDir('s1')
const MANIFEST = path.join(OUT, 'manifest.json')
const REJUDGE = path.join(OUT, 'rejudge-s1.json')
const SWATCH = path.join(ROOT, 'assets', 'style', 'style-swatch.png')
const IDENTITY = path.join(ROOT, 'assets', 'style', 'jackal-identity.png')
const input = JSON.parse(await readFile(path.join(HERE, 'input.json'), 'utf8'))
const s1Input = JSON.parse(await readFile(path.join(HERE, '..', 's1-input.json'), 'utf8'))
const MODEL = config.CF_IMAGE_MODEL // 4B only
const judgeOnly = process.argv.includes('--judge-only')

const STYLE_CORE = loadPrompt('retired/ornamental-style-core')
const STYLE_CHARACTER = loadPrompt('retired/style-character')
const AVOID = loadPrompt('retired/ornamental-avoid')
const AVOID_PLATE = loadPrompt('retired/ornamental-avoid-plate')
const costumeList = input.character.costumeTokens.join('; ')

const keys = keysPresent()
if (!keys.gemini || (!judgeOnly && !keys.cloudflare)) {
  console.error('Missing GEMINI_API_KEY or CF_ACCOUNT_ID / CF_API_TOKEN in server/.env')
  process.exit(1)
}
if (!/klein-4b/.test(MODEL)) throw new Error(`S1b is 4B only; CF_IMAGE_MODEL is ${MODEL}`)
await mkdir(OUT, { recursive: true })
await connectDb(config.MONGO_URI, 3000).catch(() => console.warn('Mongo not reachable; usage counters not updated'))

const loadJson = async (p, fallback) => (existsSync(p) ? JSON.parse(await readFile(p, 'utf8')) : fallback)
const manifest = await loadJson(MANIFEST, { startedAt: new Date().toISOString(), items: [] })
const rejudge = await loadJson(REJUDGE, { items: {} })
const save = () => writeFile(MANIFEST, JSON.stringify(manifest, null, 2))
const saveRejudge = () => writeFile(REJUDGE, JSON.stringify(rejudge, null, 2))
const fileOf = (id) => (id === 'swatch' ? SWATCH : id === 'identity' ? IDENTITY : path.join(OUT, `${id}.png`))
const spent = () => Math.round(manifest.items.filter((i) => !i.error).reduce((s, i) => s + i.neurons, 0) * 100) / 100

const png = async (file, side) => ({ buffer: await sharp(file).resize(side, side, { fit: 'inside' }).png().toBuffer(), mimeType: 'image/png' })

/** Checklist judge: candidate, swatch, optional sheet. Returns { ...checks, failures, pass, score }. */
async function judge({ file, sheetFile, kind, intent, costume }) {
  try {
    const images = [await png(file, 1024), await png(SWATCH, 768)]
    if (sheetFile) images.push(await png(sheetFile, 768))
    const prompt = renderPrompt('retired/judge-checklist-ornamental', {
      sheetLine: sheetFile ? '- Image 3: the approved CHARACTER SHEET — the identity and costume the candidate must match.' : '- (No character sheet attached: sameCharacter must be null.)',
      STYLE_CORE,
      intent,
      kind,
      costumeList: costume.length ? costume.join('; ') : '(none)',
    })
    const { data } = await generateJson({ prompt, schema: JudgeChecklistSchema, images, temperature: 0 })
    const failures = checklistFailures(data, costume)
    return { ...data, failures, pass: failures.length === 0, score: checklistScore(data, costume) }
  } catch (e) {
    console.warn(`  judge failed: ${e.message}`)
    return { error: e.message }
  }
}

const fmtJudge = (j) => (j?.error ? `judge error` : `${j.pass ? 'PASS' : 'FAIL'} ${j.score} [${j.failures.join(', ')}]`)

// ---------- 1. Re-judge S1 with the checklist judge (0 neurons)
async function rejudgeS1() {
  const s1 = JSON.parse(await readFile(path.join(S1, 'manifest.json'), 'utf8'))
  const items = s1.items.filter((i) => !i.error)
  const sheetFor = (id) => (id.includes('from9b') ? s1.chosen.sheet9b : s1.chosen.sheet4b)
  const s1Costume = s1Input.character.costumeTokens
  console.log(`Re-judging ${items.length} S1 images …`)
  for (const it of items) {
    if (rejudge.items[it.id] && !rejudge.items[it.id].judge?.error) continue
    const character = it.group === 'sheet' || it.group === 'pose'
    const intent = character
      ? `${it.group === 'sheet' ? 'character sheet' : 'pose'} of ${s1Input.character.visualDescription}; one character facing right on a plain cream background`
      : it.group === 'probe'
        ? 'a single lotus flower on a plain cream background; no people or animals'
        : 'a full-bleed landscape painting (riverbank, banyan tree, clouds); NO people or animals'
    const j = await judge({
      file: path.join(S1, it.file),
      sheetFile: it.group === 'pose' ? path.join(S1, `${sheetFor(it.id)}.png`) : null,
      kind: character ? 'character' : 'landscape',
      intent,
      costume: character ? s1Costume : [],
    })
    rejudge.items[it.id] = { group: it.group, file: it.file, oldJudge: it.judge ? { styleMatch: it.judge.styleMatch, characterMatch: it.judge.characterMatch, pass: it.judge.pass } : null, judge: j }
    console.log(`  ${it.id.padEnd(24)} old ${it.judge?.pass ? 'PASS' : 'retry'} → new ${fmtJudge(j)}`)
    await saveRejudge()
  }
  const judged = Object.values(rejudge.items).filter((r) => !r.judge.error)
  rejudge.summary = { judged: judged.length, failed: judged.filter((r) => !r.judge.pass).length, oldPassed: judged.filter((r) => r.oldJudge?.pass).length }
  await saveRejudge()
  console.log(`S1 re-judge: ${rejudge.summary.failed}/${rejudge.summary.judged} fail (old judge passed ${rejudge.summary.oldPassed})`)
}

// ---------- 2. Generation with a hard neuron cap
async function step({ id, group, prompt, refs, size, seed, judgeArgs }) {
  const existing = manifest.items.find((i) => i.id === id && !i.error)
  if (existing) {
    console.log(`= ${id} (cached, ${existing.neurons} n) ${fmtJudge(existing.judge)}`)
    return existing
  }
  const [width, height] = size
  const est = estimateNeurons(MODEL, width, height, refs.map(() => ({ width: 512, height: 512 })))
  if (spent() + est > input.budgetNeurons) throw Object.assign(new Error(`Budget: ${spent()} + ${est} > ${input.budgetNeurons} neurons`), { code: 'budget' })
  process.stdout.write(`→ ${id} [4B ${width}×${height}, ~${est} n, spent ${spent()}] … `)
  let item
  try {
    const out = await generateImage({ model: MODEL, prompt, refs: await Promise.all(refs.map((r) => readFile(fileOf(r)))), width, height, seed })
    await sharp(out.buffer).png().toFile(fileOf(id))
    item = { id, group, model: MODEL, seed: out.seed, width: out.width, height: out.height, neurons: out.neurons, ms: out.ms, refs, file: `${id}.png`, prompt }
    console.log(`${out.ms} ms, ${out.neurons} n`)
  } catch (e) {
    console.log(`FAILED: ${e.code ?? ''} ${e.message}`)
    manifest.items = manifest.items.filter((i) => i.id !== id).concat({ id, group, refs, prompt, error: { code: e.code, message: e.message } })
    await save()
    if (['quota_exhausted', 'auth', 'bad_request'].includes(e.code)) throw e
    return null
  }
  item.judge = await judge({ file: fileOf(id), ...judgeArgs })
  console.log(`  judge: ${fmtJudge(item.judge)}`)
  manifest.items = manifest.items.filter((i) => i.id !== id).concat(item)
  await save()
  return item
}

const best = (items) => items.filter(Boolean).sort((a, b) => (b.judge?.score ?? 0) - (a.judge?.score ?? 0))[0]
const swatchNote = (n) => renderPrompt('retired/swatch-note', { n })

async function generate() {
  const ch = input.character
  const charJudge = (extra) => ({ kind: 'character', costume: ch.costumeTokens, ...extra })

  // Sheets: refs [identity, swatch]
  const sheetPrompt = renderPrompt('retired/image-character-sheet', {
    STYLE_CORE, STYLE_CHARACTER, AVOID, costumeList, character: ch,
    IDENTITY_NOTE: renderPrompt('retired/identity-note', { n: 1 }), SWATCH_NOTE: swatchNote(2),
  })
  const sheets = []
  for (const seed of input.seeds.sheet) {
    sheets.push(await step({
      id: `sheet-${seed}`, group: 'sheet', prompt: sheetPrompt, refs: ['identity', 'swatch'], size: input.sizes.sheet, seed,
      judgeArgs: charJudge({ intent: `character sheet of ${ch.visualDescription}; exactly one character, full body facing right, plain cream background` }),
    }))
  }
  const sheet = best(sheets)
  if (!sheet) throw new Error('No sheet generated')
  manifest.chosen = { ...manifest.chosen, sheet: sheet.id }
  await save()
  console.log(`  sheet chosen: ${sheet.id}`)

  // Poses: refs [sheet, swatch]
  for (const pose of input.poses) {
    const prompt = renderPrompt('retired/image-pose', { STYLE_CORE, STYLE_CHARACTER, AVOID, costumeList, character: ch, pose, SWATCH_NOTE: swatchNote(2) })
    for (const seed of input.seeds.pose) {
      await step({
        id: `pose-${pose.name}-${seed}`, group: 'pose', prompt, refs: [sheet.id, 'swatch'], size: input.sizes.sheet, seed,
        judgeArgs: charJudge({ sheetFile: fileOf(sheet.id), intent: `the same jackal as the character sheet (image 3), pose: ${pose.description}, expression: ${pose.expression}; one character facing right, plain cream background` }),
      })
    }
  }

  // Plates: refs [swatch]
  const platePrompt = renderPrompt('retired/image-location-plate', {
    STYLE_CORE, AVOID: AVOID_PLATE, location: input.location, variant: { timeOfDay: input.location.timeOfDay }, SWATCH_NOTE: swatchNote(1),
  })
  for (const seed of input.seeds.plate) {
    await step({
      id: `plate-river-${seed}`, group: 'plate', prompt: platePrompt, refs: ['swatch'], size: input.sizes.plate, seed,
      judgeArgs: { kind: 'landscape', costume: [], intent: `full-bleed background plate: ${input.location.description}, ${input.location.timeOfDay}; NO people or animals; open lower third` },
    })
  }
}

try {
  await rejudgeS1()
  if (!judgeOnly) await generate()
} catch (e) {
  console.error(`Stopped: ${e.message}`)
  process.exitCode = 1
} finally {
  const ok = manifest.items.filter((i) => !i.error)
  manifest.totals = { images: ok.length, failed: manifest.items.length - ok.length, neurons: spent(), passed: ok.filter((i) => i.judge?.pass).length, budget: input.budgetNeurons }
  manifest.finishedAt = new Date().toISOString()
  await save()
  console.log(`\nTotals: ${JSON.stringify(manifest.totals)}`)
  await disconnectDb().catch(() => {})
}
