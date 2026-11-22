// M2 review (2026-11-22): revised shot plan for Jackal & Crocodile, audited beat by beat against the approved
// screenplay; new props; banyan_spot always shows the banyan tree. Saved as a new plan version (old one archived).
//   node scripts/m2-review-plan.mjs [--dry]
const BASE = process.env.SMOKE_BASE ?? 'http://127.0.0.1:8787'
const PID = '6b02c9a9dc69f902481a73b7'
const dry = process.argv.includes('--dry')

async function api(method, url, body) {
  const res = await fetch(`${BASE}/api${url}`, { method, headers: body ? { 'content-type': 'application/json' } : undefined, body: body ? JSON.stringify(body) : undefined })
  const json = await res.json().catch(() => null)
  if (!res.ok) throw new Error(`${method} ${url} → ${res.status} ${json?.error?.message} ${JSON.stringify(json?.error?.details ?? '')}`)
  return json
}

const PROPS = [
  {
    key: 'bride_dummy', size: 'tall', heightKey: 'brideDummy', relHeight: 0.9,
    description: 'a dummy bride made from a wooden stick and a round stone head, draped in a saree so it reads as a Warli woman: one solid triangle skirt and a veil over the head, standing upright, no face',
  },
  {
    key: 'bride_fallen', size: 'wide', heightKey: 'brideFallenLength', relHeight: 0.9,
    description: 'the dummy bride collapsed and lying flat on the ground: a straight wooden stick, a round stone and a crumpled saree in a low heap, side by side, horizontal',
  },
  {
    key: 'watermelon_patch', size: 'wide', heightKey: 'melonPatchLength', relHeight: 1.4, palette: 'accent',
    colours: 'green rind with darker green stripes, and saffron #E07A2E flesh with small dark seeds on the cut melon',
    description: 'a small patch of 3–4 round striped watermelons on curling vines, one melon cut open showing its flesh',
  },
]

// Cast helpers: c(key, behavior, anchor, facing, {pose, on, z})
const c = (characterKey, behavior, anchor, facing, extra = {}) => ({ characterKey, behavior, pose: null, anchor, facing, z: 1, on: null, ...extra })
const p = (propKey, anchor, z = 0) => ({ propKey, anchor, z })
const shot = (id, beatId, lineIds, purpose, locationKey, shotSize, mood, cast, props, extra = {}) => ({
  id, beatId, lineIds, purpose, locationKey, shotSize, mood, cast, props,
  camera: { move: 'hold', intensity: 1 }, transition: 'cut', ambienceTag: null, ambients: [], sfx: [], plannedSeconds: lineIds.length ? 3 + lineIds.length * 2 : 2.5,
  interaction: { needed: false, description: '' }, ...extra,
})
const RIVER = { ambienceTag: 'river', ambients: ['river'] }
const BIRDS = { ambienceTag: 'river', ambients: ['river', 'birds', 'sun'] }

const SHOTS = [
  // b1 cold open: the ambush grip on the leg (banyan root, drama)
  // caught = jackal `scared` with the crocodile in front (z) so its clamped jaws overlap the hind foot (review: no `caught` frame)
  shot('s1', 'b1', ['l1'], 'establishing', 'banyan_spot', 'wide', 'drama', [c('crocodile', 'bite', 'center-left', 'right', { z: 2 }), c('jackal', 'tremble', 'center', 'right', { z: 1 })], [p('banyan_tree', 'right')], { camera: { move: 'push-in', intensity: 1 }, ...RIVER, sfx: [{ tag: 'splash', atLineId: 'l1' }] }),
  shot('s2', 'b1', ['l2'], 'dialogue', 'banyan_spot', 'close', 'drama', [c('crocodile', 'bite', 'center-left', 'right'), c('jackal', 'talk', 'center', 'right', { z: 2 })], [p('banyan_tree', 'right')], { transition: 'dip-black', ...RIVER }),
  // b2 flashback: the river crossing and the melon feast
  shot('s3', 'b2', ['l3'], 'establishing', 'river_bank', 'wide', 'day', [c('crocodile', 'idle', 'left', 'right'), c('jackal', 'idle', 'center-right', 'left')], [], { camera: { move: 'pan-right', intensity: 1 }, ...BIRDS }),
  shot('s4', 'b2', ['l4', 'l5'], 'dialogue', 'river_bank', 'medium', 'day', [c('crocodile', 'idle', 'left', 'right'), c('jackal', 'talk', 'right', 'left')], [], RIVER),
  shot('s5', 'b2', ['l6'], 'dialogue', 'river_bank', 'medium', 'day', [c('crocodile', 'talk', 'left', 'right'), c('jackal', 'idle', 'right', 'left')], [], RIVER),
  // the river crossing: jackal SITS on the swimming crocodile's back (two cut-outs, composited)
  shot('s6', 'b2', ['l7'], 'travel', 'river_bank', 'wide', 'day', [c('crocodile', 'swim', 'center', 'right'), c('jackal', 'idle', 'center', 'right', { pose: 'sit', on: 'crocodile', z: 2 })], [], { camera: { move: 'pan-right', intensity: 2 }, transition: 'dissolve', ...RIVER }),
  shot('s7', 'b2', [], 'establishing', 'melon_field', 'wide', 'day', [c('jackal', 'walk_in', 'left', 'right')], [p('watermelon_patch', 'center-right')], { camera: { move: 'pan-right', intensity: 1 }, ambienceTag: 'birds-day', ambients: ['birds', 'sun'], plannedSeconds: 3 }),
  shot('s8', 'b2', ['l8'], 'dialogue', 'melon_field', 'medium', 'day', [c('jackal', 'talk', 'center-left', 'right')], [p('watermelon_patch', 'right')], { ambienceTag: 'birds-day', ambients: ['sun'] }),
  // the melon feast
  // eat = jackal beside the patch with the laugh_a/b swap as chewing (review: no `eat` frame)
  shot('s9', 'b2', ['l9'], 'dialogue', 'melon_field', 'medium', 'day', [c('jackal', 'laugh', 'center', 'right')], [p('watermelon_patch', 'center-right')], { transition: 'dissolve', ambienceTag: 'birds-day', ambients: ['sun'] }),
  // b3 the false promise of a bride
  shot('s10', 'b3', ['l10', 'l11'], 'dialogue', 'river_bank', 'medium', 'day', [c('crocodile', 'talk', 'left', 'right'), c('jackal', 'talk', 'right', 'left')], [], RIVER),
  shot('s11', 'b3', ['l12'], 'dialogue', 'river_bank', 'medium', 'day', [c('crocodile', 'idle', 'left', 'right'), c('jackal', 'laugh', 'right', 'left')], [], RIVER),
  shot('s12', 'b3', ['l13', 'l14'], 'dialogue', 'river_bank', 'medium', 'day', [c('crocodile', 'talk', 'left', 'right'), c('jackal', 'talk', 'right', 'left')], [], { transition: 'dissolve', ...RIVER }),
  // b4 the fake bride: built and standing → presented → the hug → the collapse
  shot('s13', 'b4', ['l15'], 'dialogue', 'banyan_spot', 'wide', 'day', [c('jackal', 'idle', 'center-left', 'right')], [p('bride_dummy', 'center-right'), p('banyan_tree', 'right')], RIVER),
  shot('s14', 'b4', ['l16'], 'dialogue', 'banyan_spot', 'medium', 'day', [c('jackal', 'talk', 'left', 'right'), c('crocodile', 'idle', 'right', 'left')], [p('bride_dummy', 'center'), p('banyan_tree', 'right')], RIVER),
  shot('s15', 'b4', ['l17'], 'dialogue', 'banyan_spot', 'medium', 'day', [c('crocodile', 'talk', 'center-right', 'left')], [p('bride_dummy', 'center-left'), p('banyan_tree', 'right')], RIVER),
  // the hug: crocodile pressed against the standing dummy (anchors adjacent, no two-figure generation)
  shot('s16', 'b4', ['l18'], 'dialogue', 'banyan_spot', 'close', 'day', [c('crocodile', 'idle', 'center', 'left', { z: 2 })], [p('bride_dummy', 'center-left', 1), p('banyan_tree', 'right')], RIVER),
  // the collapse (silent beat)
  shot('s17', 'b4', [], 'transition', 'banyan_spot', 'medium', 'drama', [c('crocodile', 'idle', 'center', 'left')], [p('bride_fallen', 'center-left', 1), p('banyan_tree', 'right')], { camera: { move: 'push-in', intensity: 1 }, sfx: [{ tag: 'thud', atLineId: null }], plannedSeconds: 2.5 }),
  shot('s18', 'b4', ['l19', 'l20'], 'dialogue', 'banyan_spot', 'medium', 'drama', [c('crocodile', 'talk', 'center', 'left')], [p('bride_fallen', 'center-left', 1), p('banyan_tree', 'right')], { transition: 'dip-black' }),
  // b5 the ambush
  shot('s19', 'b5', ['l21'], 'dialogue', 'banyan_spot', 'wide', 'night', [c('crocodile', 'idle', 'left', 'right')], [p('banyan_tree', 'center-left')], RIVER),
  shot('s20', 'b5', ['l22'], 'dialogue', 'banyan_spot', 'wide', 'day', [c('crocodile', 'idle', 'left', 'right'), c('jackal', 'talk', 'right', 'left')], [p('banyan_tree', 'center-left')], BIRDS),
  // the ambush grip on the leg
  shot('s21', 'b5', ['l23'], 'dialogue', 'banyan_spot', 'medium', 'drama', [c('crocodile', 'bite', 'left', 'right', { z: 2 }), c('jackal', 'tremble', 'center-left', 'right', { z: 1 })], [p('banyan_tree', 'right')], { ...RIVER, sfx: [{ tag: 'splash', atLineId: 'l23' }] }),
  shot('s22', 'b5', ['l24'], 'dialogue', 'banyan_spot', 'close', 'drama', [c('crocodile', 'bite', 'left', 'right', { z: 2 }), c('jackal', 'tremble', 'center-left', 'right', { z: 1 })], [p('banyan_tree', 'right')], RIVER),
  shot('s23', 'b5', ['l25'], 'dialogue', 'banyan_spot', 'medium', 'drama', [c('crocodile', 'bite', 'left', 'right', { z: 2 }), c('jackal', 'talk', 'center-left', 'right', { z: 1 })], [p('banyan_tree', 'right')], RIVER),
  // b6 the root trick
  shot('s24', 'b6', ['l26', 'l27'], 'dialogue', 'banyan_spot', 'medium', 'drama', [c('crocodile', 'bite', 'left', 'right'), c('jackal', 'talk', 'center-left', 'right', { z: 2 })], [p('banyan_tree', 'right')], RIVER),
  shot('s25', 'b6', ['l28'], 'dialogue', 'banyan_spot', 'medium', 'drama', [c('crocodile', 'bite', 'left', 'right'), c('jackal', 'talk', 'center-left', 'right', { z: 2 })], [p('banyan_tree', 'right')], RIVER),
  // the crocodile lets go and lunges at the root; the jackal jumps free
  shot('s26', 'b6', ['l29'], 'dialogue', 'banyan_spot', 'medium', 'day', [c('crocodile', 'jab', 'left', 'right'), c('jackal', 'hop', 'center-right', 'right', { z: 2 })], [p('banyan_tree', 'center')], { ...RIVER, sfx: [{ tag: 'snap', atLineId: 'l29' }] }),
  // the escape
  shot('s27', 'b6', ['l30'], 'dialogue', 'banyan_spot', 'medium', 'day', [c('crocodile', 'idle', 'left', 'right'), c('jackal', 'laugh', 'right', 'left')], [p('banyan_tree', 'center-left')], RIVER),
  shot('s28', 'b6', ['l31'], 'dialogue', 'banyan_spot', 'wide', 'day', [c('crocodile', 'talk', 'left', 'right'), c('jackal', 'walk_out', 'center-right', 'right')], [p('banyan_tree', 'center-left')], { transition: 'dissolve', ...RIVER, sfx: [{ tag: 'whoosh', atLineId: 'l31' }] }),
  // b7 reflection
  shot('s29', 'b7', ['l32'], 'dialogue', 'banyan_spot', 'wide', 'day', [c('crocodile', 'idle', 'left', 'right', { pose: 'sad' })], [p('banyan_tree', 'center-left')], RIVER),
  shot('s30', 'b7', ['l33'], 'establishing', 'river_bank', 'wide', 'day', [], [], { camera: { move: 'pull-out', intensity: 1 }, ...BIRDS }),
]

async function main() {
  const cast = await api('GET', `/projects/${PID}/cast`)
  if (!dry) {
    await api('PATCH', `/projects/${PID}/locations/banyan_spot`, { requiredProps: ['banyan_tree'] })
    for (const pr of PROPS) {
      if (cast.props.some((x) => x.key === pr.key)) await api('PATCH', `/projects/${PID}/props/${pr.key}`, (({ key: _k, ...rest }) => rest)(pr))
      else await api('POST', `/projects/${PID}/props`, pr)
    }
  }
  if (dry) return console.log(`${SHOTS.length} shots (dry run, not saved)`)
  const r = await api('PUT', `/projects/${PID}/shots`, { note: 'M2 review: beat-by-beat staging (crossing, feast, bride, grip, root trick, escape)', shots: SHOTS })
  console.log(`saved ${r.shots.length} shots; warnings ${JSON.stringify(r.checks.warnings)}; fixes ${JSON.stringify(r.checks.fixes)}`)
  console.log('\nshot purpose      size   mood  lines      cast (behaviour/pose, on)                         props')
  for (const s of r.shots) {
    const castTxt = s.cast.map((x) => `${x.characterKey}:${x.behavior}${x.pose ? `/${x.pose}` : ''}${x.on ? ` on ${x.on}` : ''}`).join(' ') || '—'
    console.log(`${s.shotId.padEnd(4)} ${s.purpose.padEnd(12)} ${s.shotSize.padEnd(6)} ${s.mood.padEnd(5)} ${(s.lineIds.join(',') || '—').padEnd(10)} ${castTxt.padEnd(50)} ${s.props.map((x) => x.propKey).join(', ') || '—'}  @${s.locationKey}`)
  }
  const banyan = r.shots.filter((s) => s.locationKey === 'banyan_spot')
  console.log(`\nbanyan_spot shots: ${banyan.length}; with banyan_tree: ${banyan.filter((s) => s.props.some((x) => x.propKey === 'banyan_tree')).length}`)
  const m = r.manifest
  console.log('\nnew/missing manifest items:')
  for (const i of m.items.filter((x) => x.required && x.status !== 'approved')) console.log(`  ${i.status.padEnd(9)} ${i.slot.padEnd(34)} first ${i.estFirst} n · ×1.5 ${i.estNeurons} n ${i.ready ? '' : `(waiting: ${i.blockedBy})`}`)
  console.log(`totals: ${JSON.stringify(m.totals)}`)
}

main().catch((e) => {
  console.error(`FAIL ${e.message}`)
  process.exit(1)
})
