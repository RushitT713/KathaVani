// M2 pure logic: Warli prompts, judge rules, poses, manifest + cost, shot-plan checks, per-item stale rows, slots.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { PROMPTS_DIR, render } from '../src/lib/template.js'
import { warliPreset } from '../src/lib/seed.js'
import { slotPromptSpec, copyPromptText } from '../src/lib/imagePrompts.js'
import { parseSlot, slotStatus, slotSet } from '../src/lib/slots.js'
import { JudgeChecklistSchema, checklistFailures, hardFailures, summariseJudge } from '../src/lib/schemas/judge.js'
import { framesForCast, parseFrame, poseText, isLong } from '../src/lib/poses.js'
import { deriveManifest, slotNeurons, batchItems, framesForCharacter } from '../src/lib/manifest.js'
import { checkShotPlan, screenplayContext } from '../src/lib/shotplanChecks.js'
import { characterEdit, propEdit, locationEdit } from '../src/lib/stale.js'
import { effectiveHeights } from '../src/lib/heights.js'
import { tagOf } from '../src/lib/audioLibrary.js'
import { lineStyle, firstLineOf } from '../src/lib/voices.js'
import { defaultVoice } from '../src/pipeline/cast.js'
import { judgeVars } from '../src/pipeline/judge.js'
import { budgetPause } from '../src/pipeline/images.js'
import { jsonSchemaFor } from '../src/providers/gemini.js'
import { validScreenplay } from './helpers/screenplay.js'

const preset = warliPreset()
const jackal = { key: 'jackal', visualDescription: 'a jackal standing upright like a person, small turban', signatureFeatures: ['pointed ears', 'bushy tail'], heightKey: 'jackal', relHeight: 0.7 }
const croc = { key: 'crocodile', visualDescription: 'a long crocodile with a crosshatch body', signatureFeatures: ['long toothed snout'], heightKey: 'crocodileLength', relHeight: 1.1 }

// ── Prompts ──
test('no Ornamental Folk text in any active prompt template', () => {
  const active = readdirSync(PROMPTS_DIR).filter((f) => f.endsWith('.md'))
  for (const f of active) {
    const t = readFileSync(path.join(PROMPTS_DIR, f), 'utf8')
    assert.doesNotMatch(t, /stippl|Kalamkari|Pattachitra|swatch|cream background|#F4E8CD|costume/i, f)
  }
})

test('sheet prompt: STYLE_CORE + CHARACTER_FRAME + subject + AVOID, no refs; long animals 1024×512', () => {
  const s = slotPromptSpec(parseSlot('char:jackal:sheet'), { preset, character: jackal })
  assert.ok(s.prompt.startsWith(preset.styleCore))
  assert.match(s.prompt, /#8B4A2B/)
  assert.match(s.prompt, /Subject: a jackal standing upright/)
  assert.match(s.prompt, /Pose: standing, neutral, mouth closed\./)
  assert.ok(s.prompt.endsWith(preset.avoid))
  assert.deepEqual([s.width, s.height, s.refRoles.length], [1024, 1024, 0])
  const c = slotPromptSpec(parseSlot('char:crocodile:sheet'), { preset, character: croc })
  assert.deepEqual([c.width, c.height], [1024, 512])
  assert.doesNotMatch(c.prompt, /\n\n/)
})

test('_a frame uses the sheet as image 1 and names the signature features; _b is an edit of _a with PAIR_NOTE + change', () => {
  const a = slotPromptSpec(parseSlot('char:jackal:pose:talk_a'), { preset, character: jackal })
  assert.deepEqual(a.refRoles, ['sheet'])
  assert.match(a.prompt, /keep the same character, pointed ears, bushy tail and style; change only the pose/)
  assert.match(a.prompt, /Pose: standing upright, one front paw\/hand raised/)
  const b = slotPromptSpec(parseSlot('char:jackal:pose:talk_b'), { preset, character: jackal, note: 'open the jaw wider' })
  assert.deepEqual(b.refRoles, ['pose:talk_a'])
  assert.match(b.prompt, /Image 1 is this exact figure\..*change only the jaw: the mouth is now wide open/s)
  assert.match(b.prompt, /Note: open the jaw wider\.\n/)
  assert.equal(b.judgeKind, 'pose-b')
  const s = slotPromptSpec(parseSlot('char:crocodile:pose:talk_a'), { preset, character: croc })
  assert.match(s.prompt, /lying flat on its belly/)
})

test('prop and plate prompts: sizes, band text, plate never says panel/frame except in the AVOID list', () => {
  const p = slotPromptSpec(parseSlot('prop:banyan'), { preset, prop: { key: 'banyan', description: 'a banyan tree', size: 'tall' } })
  assert.deepEqual([p.width, p.height], [768, 1024])
  assert.match(p.prompt, /no ground line under it/)
  const w = slotPromptSpec(parseSlot('prop:stone'), { preset, prop: { key: 'stone', description: 'a flat stone', size: 'wide' } })
  assert.deepEqual([w.width, w.height], [1024, 768])
  const pl = slotPromptSpec(parseSlot('loc:river_bank:plate'), { preset, location: { key: 'river_bank', band: 'river', description: 'x' } })
  assert.deepEqual([pl.width, pl.height], [2048, 768])
  assert.equal(pl.sizes.length, 3)
  assert.match(pl.prompt, /Below the ground line, a band of wavy white river lines\./)
  assert.match(pl.prompt, /Full-bleed, edge-to-edge/)
  assert.doesNotMatch(pl.prompt.replace(preset.avoidPlate, '').replace(preset.styleCore, ''), /panel|frame/i)
})

test('copy prompt (§2.8): attach list in order, prompt, aspect', () => {
  const t = copyPromptText({ prompt: 'P', width: 1024, height: 512, refs: [{ file: 'talk_a.png', role: 'jackal talk_a' }] })
  assert.match(t, /^Attach these images in this order: 1\) talk_a\.png \(jackal talk_a\)\nThen paste:\n\nP\n\nOutput: one image, 1024×512 \(2:1\), white paint/)
  assert.match(copyPromptText({ prompt: 'P', width: 2048, height: 768 }), /^Attach no images\./)
})

// ── Slots + poses ──
test('slot ids parse; unknown frames and malformed ids are rejected', () => {
  assert.deepEqual(parseSlot('char:jackal:pose:walk_b'), { slot: 'char:jackal:pose:walk_b', type: 'char', key: 'jackal', part: 'pose', frame: 'walk_b', pose: 'walk', kind: 'pair', ab: 'b' })
  assert.equal(parseSlot('char:jackal:pose:scared').kind, 'single')
  assert.equal(parseSlot('loc:river_bank:plate').part, 'plate')
  assert.throws(() => parseSlot('char:jackal:pose:dance_a'))
  assert.throws(() => parseSlot('char:Jackal:sheet'))
  assert.deepEqual(slotSet(parseSlot('char:j:pose:talk_a'), { approved: true }), { 'poses.$.approved': true })
  assert.equal(slotStatus({ assetId: 'x', approved: true, stale: true }), 'stale')
})

test('behaviour → frames (§3.8) and pose texts by body type', () => {
  assert.deepEqual(framesForCast({ behavior: 'talk' }), ['talk_a', 'talk_b'])
  assert.deepEqual(framesForCast({ behavior: 'walk_out' }), ['walk_a', 'walk_b'])
  assert.deepEqual(framesForCast({ behavior: 'sink' }), ['swim_a', 'swim_b'])
  assert.deepEqual(framesForCast({ behavior: 'tremble' }), ['scared'])
  assert.deepEqual(framesForCast({ behavior: 'idle', pose: 'happy' }), ['happy'])
  assert.deepEqual(framesForCast({ behavior: 'idle' }), ['talk_a'])
  assert.ok(isLong('crocodileLength') && !isLong('jackal'))
  assert.match(poseText('swim_b', croc).change, /No fins, no flippers, no shadow/)
  assert.equal(parseFrame('swim_a').frame, 'a')
})

// ── Judge ──
const check = (value) => ({ evidence: 'e', value })
const goodJudge = () => ({
  whiteOnlyPaint: check(true), geometricConstruction: check(true), lettersOrGlyphs: check(false), extraFigures: check(false), borderOrMargins: check(false),
  facingRight: check(true), plainWall: check(true), sameCharacter: check(null), poseMatchesIntent: check(null), pairMatch: check(null), plateEmpty: check(null),
  signatureFeatures: [{ item: 'pointed ears', evidence: 'e', present: true }], reason: 'ok',
})

test('Warli judge: pass computed in code; white-only and features are soft; faults are hard', () => {
  assert.ok(jsonSchemaFor(JudgeChecklistSchema).properties.pairMatch)
  assert.deepEqual(checklistFailures(goodJudge(), ['pointed ears']), [])
  assert.equal(summariseJudge(goodJudge(), ['pointed ears']).verdict, 'pass')
  const soft = { ...goodJudge(), whiteOnlyPaint: check(false) }
  assert.deepEqual(hardFailures(soft), [])
  assert.equal(summariseJudge(soft).verdict, 'soft')
  assert.deepEqual(checklistFailures(goodJudge(), ['pointed ears', 'turban']), ['feature:turban'])
  const hard = { ...goodJudge(), extraFigures: check(true), pairMatch: check(false) }
  assert.deepEqual(hardFailures(hard), ['extraFigures', 'pairMatch'])
  assert.equal(summariseJudge(hard).verdict, 'retry')
  assert.ok(summariseJudge(hard).score < summariseJudge(soft).score)
})

test('judge prompt variables per kind', () => {
  const plate = judgeVars('plate', { intent: 'x', styleCore: 'S' })
  assert.match(plate.nullPlate, /Plates only/)
  assert.match(plate.nullCharacters, /null/)
  const b = judgeVars('pose-b', { intent: 'x', styleCore: 'S', signatureFeatures: ['tail'] })
  assert.match(b.refLine, /_a FRAME/)
  assert.match(b.nullPair, /image 2/)
  assert.equal(b.signatureList, 'tail')
})

// ── Manifest + cost ──
const shots = [
  { cast: [{ characterKey: 'jackal', behavior: 'talk' }, { characterKey: 'crocodile', behavior: 'swim' }], props: [{ propKey: 'banyan' }], locationKey: 'river' },
  { cast: [{ characterKey: 'jackal', behavior: 'tremble' }], props: [], locationKey: 'river' },
]

test('cost model: measured S1e costs (PROMPTS §5)', () => {
  assert.equal(slotNeurons({ width: 1024, height: 1024, refs: 1 }), 109.57)
  assert.equal(slotNeurons({ width: 1024, height: 512, refs: 1 }), 57.47)
  assert.equal(slotNeurons({ width: 768, height: 1024 }), 104.2)
  assert.equal(slotNeurons({ width: 2048, height: 768 }), 208.4)
})

test('manifest: sheet + talk_a always, frames from behaviours, used props/plates only, readiness by approvals', () => {
  assert.deepEqual(framesForCharacter('jackal', shots), ['talk_a', 'scared', 'talk_b'])
  const m = deriveManifest({
    characters: [{ ...jackal, sheet: { assetId: 'a1', approved: true }, poses: [{ name: 'talk_a', assetId: 'p1', approved: true }] }, { ...croc, sheet: {}, poses: [] }],
    props: [{ key: 'banyan', size: 'tall', image: {} }, { key: 'unused', size: 'wide', image: {} }],
    locations: [{ key: 'river', band: 'river', plate: {} }, { key: 'field', band: 'field', plate: {} }],
    shots,
  })
  const by = Object.fromEntries(m.items.map((i) => [i.slot, i]))
  assert.equal(by['char:jackal:sheet'].estFirst, 208.4) // 2 seeds × 104.2
  assert.equal(by['char:jackal:sheet'].estNeurons, 312.6) // × the 1.5 retry factor (approved M2 review)
  assert.equal(by['char:jackal:pose:talk_b'].ready, true) // talk_a approved
  assert.equal(by['char:crocodile:pose:swim_a'].ready, false)
  assert.match(by['char:crocodile:pose:swim_a'].blockedBy, /sheet/)
  assert.equal(by['prop:unused'].required, false)
  assert.equal(by['loc:field:plate'].required, false)
  assert.equal(m.totals.required, 10)
  assert.equal(m.totals.approved, 2)
  assert.deepEqual(batchItems(m.items, 'frames-b').map((i) => i.slot), ['char:jackal:pose:talk_b'])
  assert.deepEqual(batchItems(m.items, 'sheets').map((i) => i.slot), ['char:crocodile:sheet'])
})

// ── Shot plan checks ──
function ctxFor(sp) {
  return { ...screenplayContext(sp), characters: [jackal, croc], propKeys: ['banyan'], locationKeys: ['river'], tags: { ambience: ['river'], sfx: ['splash'] } }
}
const lineIds = (sp) => sp.beats.flatMap((b) => b.lines.map((l) => l.id))

test('shot plan: dialogue → hold and speaker → talk are fixed; unknown keys and missing lines are errors', () => {
  const sp = validScreenplay({ bodyLines: 2 })
  const ids = lineIds(sp) // l1 (crocodile), l2 (narrator), l3 (croc), l4 (jackal), l99 (narrator)
  const base = { purpose: 'establishing', locationKey: 'river', shotSize: 'wide', mood: 'day', props: [], ambienceTag: 'river', ambients: [], sfx: [], plannedSeconds: 4, transition: 'cut', interaction: { needed: false } }
  const plan = {
    shots: [
      { ...base, id: 's1', lineIds: ids.slice(0, 2), cast: [{ characterKey: 'crocodile', behavior: 'idle', pose: 'sit', anchor: 'left', facing: 'right', z: 1 }], camera: { move: 'pan-left', intensity: 2 } },
      { ...base, id: 's2', purpose: 'dialogue', lineIds: ids.slice(2), cast: [{ characterKey: 'crocodile', behavior: 'talk', pose: null, anchor: 'left', facing: 'right', z: 1 }, { characterKey: 'jackal', behavior: 'talk', pose: 'happy', anchor: 'right', facing: 'left', z: 1 }], camera: { move: 'hold', intensity: 1 }, ambienceTag: 'thunder', sfx: [{ tag: 'splash', atLineId: null }, { tag: 'boom', atLineId: null }] },
    ],
  }
  const r = checkShotPlan(plan, ctxFor(sp))
  assert.deepEqual(r.errors, [])
  assert.equal(r.shots[0].purpose, 'dialogue')
  assert.deepEqual(r.shots[0].camera, { move: 'hold', intensity: 1 })
  assert.equal(r.shots[0].cast[0].behavior, 'talk')
  assert.equal(r.shots[1].cast[1].pose, null)
  assert.equal(r.shots[1].ambienceTag, null)
  assert.deepEqual(r.shots[1].sfx.map((x) => x.tag), ['splash'])
  assert.ok(r.fixes.length >= 4)

  const bad = structuredClone(plan)
  bad.shots[1].lineIds = ids.slice(3)
  bad.shots[1].locationKey = 'moon'
  bad.shots[1].props = [{ propKey: 'cart', anchor: 'left', z: 0 }]
  const e = checkShotPlan(bad, ctxFor(sp)).errors.join(' ')
  assert.match(e, /unknown location "moon"/)
  assert.match(e, /unknown prop "cart"/)
  assert.match(e, /Lines in no shot: l3/)
})

test('shot plan: a speaker missing from the cast and out-of-order lines are errors', () => {
  const sp = validScreenplay({ bodyLines: 2 })
  const ids = lineIds(sp)
  const s = (id, l, cast) => ({ id, lineIds: l, purpose: 'dialogue', locationKey: 'river', shotSize: 'wide', mood: 'day', props: [], cast, camera: { move: 'hold', intensity: 1 }, sfx: [], ambients: [], interaction: { needed: false } })
  const r = checkShotPlan({ shots: [s('s1', [ids[1], ids[0]], []), s('s2', ids.slice(2), [])] }, ctxFor(sp))
  assert.match(r.errors.join(' '), /crocodile speaks a line here but is not in the cast/)
  assert.match(r.errors.join(' '), /out of screenplay order/)
})

// ── Per-item stale rows (PRD §5.2) ──
test('character visual edit → sheet and frames stale, G3 revoked; height edit is render-only; voice edit resets voice approval', () => {
  const before = { ...jackal, sheet: { assetId: 'a' }, poses: [{ name: 'talk_a', assetId: 'b' }], voice: { voiceName: 'Puck', style: 's', pace: 'normal', approved: true } }
  const v = characterEdit(before, { visualDescription: 'a jackal on all fours' })
  assert.equal(v.update.$set['sheet.stale'], true)
  assert.equal(v.update.$set['poses.$[f].stale'], true)
  assert.deepEqual(v.options.arrayFilters, [{ 'f.assetId': { $ne: null } }])
  assert.equal(v.revokeG3, true)
  const h = characterEdit(before, { relHeight: 0.8 })
  assert.equal(h.renderOnly, true)
  assert.equal(h.update.$set['sheet.stale'], undefined)
  const vo = characterEdit(before, { voice: { voiceName: 'Kore' } })
  assert.equal(vo.update.$set['voice.voiceName'], 'Kore')
  assert.equal(vo.update.$set['voice.approved'], false)
  assert.equal(characterEdit({ ...jackal, sheet: {}, poses: [] }, { visualDescription: 'x y z' }).revokeG3, false)
})

test('prop/location edits mark their image stale only when it exists', () => {
  assert.equal(propEdit({ description: 'a', image: { assetId: 'x' } }, { description: 'b' }).update.$set['image.stale'], true)
  assert.equal(propEdit({ description: 'a', image: {} }, { description: 'b' }).revokeG3, false)
  assert.equal(locationEdit({ band: 'river', plate: { assetId: 'x' } }, { band: 'field' }).update.$set['plate.stale'], true)
  assert.equal(locationEdit({ band: 'river', name: 'n', plate: { assetId: 'x' } }, { name: 'm' }).revokeG3, false)
})

// ── Heights, audio tags, voices, budget ──
test('height table precedence: override > cast > table', () => {
  const t = { _note: 'x', basePx: 300, frameH: 1080, groundLine: 0.7, human: 1, jackal: 0.7, tree: 2.2 }
  const h = effectiveHeights(t, { characters: [{ heightKey: 'crocodileLength', relHeight: 1.1 }, { heightKey: 'jackal', relHeight: 0.9 }], overrides: { tree: 2.5, groundLine: 0.72 } })
  assert.equal(h.values.jackal, 0.7) // the style table wins over an analysis guess for a known key
  assert.equal(h.values.crocodileLength, 1.1)
  assert.equal(h.sources.crocodileLength, 'cast')
  assert.equal(h.values.tree, 2.5)
  assert.equal(h.groundLine, 0.72)
  assert.equal(h.values._note, undefined)
})

test('audio tags, voice style string, default voices, budget pause', () => {
  assert.equal(tagOf('river-2.mp3'), 'river')
  assert.equal(tagOf('night-cricket.mp3'), 'night-cricket')
  assert.equal(lineStyle({ style: 'Warm.', pace: 'slow' }, { emotion: 'sad', direction: 'quietly' }), 'Warm. Pace: unhurried. Emotion for this line: sad. quietly. Speak natural Gujarati.')
  const sp = validScreenplay({ bodyLines: 2 })
  assert.equal(firstLineOf(sp, 'narrator').id, 'l2')
  assert.equal(firstLineOf(sp, 'jackal').id, 'l4')
  assert.equal(defaultVoice({ role: 'protagonist / trickster', traits: [] }).voiceName, 'Puck')
  assert.equal(defaultVoice({ role: 'deceived friend', heightKey: 'crocodileLength' }).voiceName, 'Algenib')
  const p = budgetPause(9900, 208.4, 10000)
  assert.equal(p.defer, true)
  assert.equal(p.code, 'budget_paused')
  assert.ok(p.retryAfterMs > 0)
  assert.equal(render('{{NOTE}}x', { NOTE: '' }), 'x')
})

test('M2 review: laugh/bite pairs and caught/eat singles; speaking with bite/laugh is allowed', () => {
  assert.deepEqual(framesForCast({ behavior: 'bite' }), ['bite_a', 'bite_b'])
  assert.deepEqual(framesForCast({ behavior: 'laugh' }), ['laugh_a', 'laugh_b'])
  assert.deepEqual(framesForCast({ behavior: 'idle', pose: 'caught' }), ['caught'])
  assert.match(poseText('bite_b', croc).change, /gripping tighter/)
  assert.match(poseText('caught', jackal).description, /stretched far back/)
  const sp = validScreenplay({ bodyLines: 2 })
  const ids = lineIds(sp)
  const s = (id, l, cast, extra = {}) => ({ id, lineIds: l, purpose: 'dialogue', locationKey: 'river', shotSize: 'wide', mood: 'day', props: [], cast, camera: { move: 'hold', intensity: 1 }, sfx: [], ambients: [], interaction: { needed: false }, ...extra })
  const c = (k, behavior, extra = {}) => ({ characterKey: k, behavior, pose: null, anchor: 'center', facing: 'right', z: 1, ...extra })
  const r = checkShotPlan({ shots: [
    s('s1', ids.slice(0, 2), [c('crocodile', 'bite'), c('jackal', 'idle', { pose: 'caught' })]),
    s('s2', ids.slice(2), [c('crocodile', 'swim'), c('jackal', 'laugh', { on: 'crocodile' })]),
  ] }, { ...ctxFor(sp), requiredProps: { river: ['banyan'] } })
  assert.deepEqual(r.errors, [])
  assert.equal(r.shots[0].cast[0].behavior, 'bite') // speaking crocodile keeps its grip
  assert.equal(r.shots[0].cast[1].pose, 'caught')
  assert.deepEqual(r.shots[1].props.map((p) => p.propKey), ['banyan']) // landmark prop added
  const bad = checkShotPlan({ shots: [s('s1', ids, [c('crocodile', 'talk'), c('jackal', 'idle', { on: 'hippo' })])] }, ctxFor(sp))
  assert.match(bad.errors.join(' '), /jackal is "on" hippo, who is not in this shot/)
})

test('accent prop: colour exception prompt, colour expected by the judge intent', () => {
  const p = slotPromptSpec(parseSlot('prop:watermelon_patch'), { preset, accentKey: 'saffron', prop: { key: 'watermelon_patch', description: '3–4 striped melons', size: 'wide', palette: 'accent', colours: 'green rind, saffron #E07A2E flesh' } })
  assert.equal(p.template, 'image-prop-accent')
  assert.match(p.prompt, /one exception to "only white paint": paint it in flat solid colours, green rind, saffron #E07A2E flesh/)
  assert.match(p.intent, /colour is expected/)
})
