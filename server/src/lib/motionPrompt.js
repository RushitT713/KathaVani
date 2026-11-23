// "Copy motion prompt" for any shot: the S2i prompt (scripts/spikes/s2i/prompts.json) when the shot has one, else a prompt
// built from the shot plan in the same style. Pure; the route supplies the shot, its location and the repo prompt file.
const HEAD = 'Flat Warli folk painting on a red mud wall, white paint figures, completely static camera, no zoom, no pan.'
const TAIL = 'Flat 2D, no shading, no 3D, no new objects, no text.'

const name = (k) => String(k).replace(/_/g, ' ')
const behind = (c) => (c.facing === 'left' ? 'right' : 'left') // a character walks in from behind itself

const ACTIONS = {
  idle: (n) => `The white ${n} stands almost still, breathing very slightly.`,
  talk: (n) => `The white ${n} talks, its head and body moving in small stiff nods.`,
  laugh: (n) => `The white ${n} throws its head back laughing, shaking a little.`,
  walk_in: (n, c) => `The white ${n} walks in from the ${behind(c)} edge of the frame and stops.`,
  walk_out: (n, c) => `The white ${n} turns and trots away out of the frame to the ${c.facing === 'left' ? 'left' : 'right'}.`,
  hop: (n) => `The white ${n} hops forward in two or three stiff jumps.`,
  tremble: (n) => `The white ${n} trembles with fear, shaking in place.`,
  sink: (n) => `The white ${n} slowly sinks below the water line until only its eyes show.`,
  jab: (n) => `The white ${n} jabs forward sharply with its snout or hand.`,
  swim: (n) => `The white ${n} swims slowly along the river, its body swaying.`,
  bite: (n) => `The white ${n} opens its jaws wide and snaps them shut.`,
}

/** @param {{shot: object, painted?: string[], saved?: {prompt?: string}|null}} p */
export function motionPrompt({ shot, painted = [], saved = null }) {
  if (saved?.prompt) return { prompt: saved.prompt, source: 'prompts.json' }
  const acts = (shot.cast ?? []).map((c) => (ACTIONS[c.behavior] ?? ACTIONS.idle)(name(c.characterKey), c))
  if (!acts.length) acts.push('Nothing moves except the water shimmering and the clouds drifting very slowly.')
  const still = [...new Set([...painted.map(name), ...(shot.props ?? []).map((p) => name(p.propKey))])]
  const stays = `${still.length ? `The ${still.join(', ')} and the ground lines` : 'The ground lines'} stay perfectly still.`
  return { prompt: [HEAD, ...acts, stays, TAIL].join(' '), source: 'generated' }
}
