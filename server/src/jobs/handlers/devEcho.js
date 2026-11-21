// Dummy job used by the smoke test: proves the node runner claims, reports progress and completes.
export async function devEcho(payload, ctx) {
  await ctx.progress(50, 'echoing')
  await new Promise((r) => setTimeout(r, 200))
  await ctx.checkCancelled()
  return { echo: payload, handledBy: 'node' }
}
