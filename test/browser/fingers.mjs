/**
 * Real touches on a page. Fingers are {id: [x, y]}, and each call says where all of
 * them are now. Lifting one is a call without it.
 */
export async function fingers(context, page) {
  const client = await context.newCDPSession(page)
  let down = {}
  const points = (all) => Object.entries(all).map(([id, [x, y]]) => ({ id: Number(id), x, y }))
  const send = (type, all) => client.send('Input.dispatchTouchEvent', { type, touchPoints: points(all) })
  return {
    client,
    async land(at, id = 1) {
      down = { ...down, [id]: at }
      await send('touchStart', down)
    },
    async to(at, { id = 1, steps = 6, wait = 16 } = {}) {
      const from = down[id]
      for (let step = 1; step <= steps; step++) {
        down = { ...down, [id]: from.map((value, axis) => value + ((at[axis] - value) * step) / steps) }
        await send('touchMove', down)
        await page.waitForTimeout(wait)
      }
    },
    async lift() {
      if (!Object.keys(down).length) return
      down = {}
      await send('touchEnd', {})
    },
    async cancel() {
      if (!Object.keys(down).length) return
      down = {}
      await send('touchCancel', {})
    }
  }
}
