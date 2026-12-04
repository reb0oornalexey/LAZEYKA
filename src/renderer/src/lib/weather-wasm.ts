import engineData from '../../../../native/weather/target/wasm32-unknown-unknown/release/lazeyka_weather.wasm?url&inline'
import { activeHoliday, WEATHER_MODES, type WeatherHoliday, type WeatherPoint, type WeatherSettings, type WeatherTree } from '../../../shared/weather'

interface WeatherEngine extends WebAssembly.Exports {
  memory: WebAssembly.Memory
  weather_new(width: number, height: number, seed: number): number
  weather_free(engine: number): void
  weather_reset(engine: number): void
  weather_step(engine: number, dt: number, mode: number, intensity: number, flags: number, x: number, y: number): number
  weather_particles(engine: number): number
  weather_powder_count(engine: number): number
  weather_powder(engine: number): number
  weather_ground(engine: number): number
  weather_decoration(mode: number): number
  weather_decoration_width(): number
  weather_decoration_height(): number
  weather_sparks(time: number, output: number): void
  weather_spark_count(): number
  weather_spark_buffer(): number
}

const COLORS = [
  ['#e5f3ff', '#fff', '#bddcff', '#fff'],
  ['#ffc46b', '#e88b4b', '#b65035', '#f4a54b'],
  ['#91c7fa', '#aed8ff', '#d2eeff', '#c3deff'],
  ['#fcbfdc', '#ffe0ee', '#eb88b6', '#fbc1d6']
]
const PARTICLE_FLOATS = 9
const GRAIN = 12
const SPARK_COLORS = ['#ffcf79', '#f4a0ca', '#9addef']
let engineModule: Promise<WebAssembly.Module> | undefined

function loadEngine(): Promise<WebAssembly.Module> {
  engineModule ??= Promise.resolve().then(() => {
    const bytes = Uint8Array.from(atob(engineData.slice(engineData.indexOf(',') + 1)), (character) => character.charCodeAt(0))
    return WebAssembly.compile(bytes)
  }).catch((error: unknown) => {
    engineModule = undefined
    throw error
  })
  return engineModule
}

function paintParticle(ctx: CanvasRenderingContext2D, mode: number, x: number, y: number, size: number, angle: number, color: number): void {
  ctx.beginPath()
  if (mode === 2) {
    ctx.strokeStyle = COLORS[mode][color]
    ctx.moveTo(x, y)
    ctx.lineTo(x + 2, y - 8 - size * 4)
    ctx.lineWidth = 0.6 + size * 0.24
    ctx.stroke()
    return
  }
  ctx.fillStyle = COLORS[mode][color]
  if (mode === 1 || mode === 3) {
    ctx.ellipse(x, y, size * 1.4, size * (0.46 + Math.abs(Math.cos(angle)) * 0.45), angle, 0, Math.PI * 2)
  } else {
    ctx.arc(x, y, size, 0, Math.PI * 2)
    ctx.strokeStyle = '#7390ad38'
    ctx.lineWidth = 0.5
    ctx.stroke()
  }
  ctx.fill()
}

let spriteEngine: Promise<WeatherEngine> | undefined
export async function paintHoliday(
  canvas: HTMLCanvasElement,
  holiday: Exclude<WeatherHoliday, 'none'>,
  style: WeatherTree,
  signal: AbortSignal,
  followsCursor: () => boolean
): Promise<void> {
  if (holiday === 'newYear' && style === 'snowhush') {
    try {
      const png = await window.electron.ipcRenderer.invoke('weather:treeArt') as Uint8Array
      const copy = Uint8Array.from(png)
      const bitmap = await createImageBitmap(new Blob([copy], { type: 'image/png' }))
      if (!signal.aborted) mountFirArt(canvas, bitmap, signal, followsCursor)
      bitmap.close()
      return
    } catch { /* Use the built-in decoration if the separate image cannot be read. */ }
  }
  spriteEngine ??= loadEngine().then(async (module) => (await WebAssembly.instantiate(module)).exports as WeatherEngine)
    .catch((error: unknown) => { spriteEngine = undefined; throw error })
  const wasm = await spriteEngine
  if (signal.aborted) return
  const width = wasm.weather_decoration_width()
  const height = wasm.weather_decoration_height()
  const rgba = new Uint8ClampedArray(width * height * 4)
  const offset = wasm.weather_decoration(holiday === 'newYear' ? 4 : 5)
  const pixels = new Uint32Array(wasm.memory.buffer, offset, width * height)
  for (let i = 0; i < pixels.length; i++) {
    const color = pixels[i]
    const alpha = color >>> 24
    if (alpha === 0) continue
    const scale = 255 / alpha
    rgba[4 * i] = ((color >>> 16) & 255) * scale
    rgba[4 * i + 1] = ((color >>> 8) & 255) * scale
    rgba[4 * i + 2] = (color & 255) * scale
    rgba[4 * i + 3] = alpha
  }
  canvas.width = width
  canvas.height = height
  const imageData = new ImageData(rgba, width, height)
  if (holiday === 'halloween') {
    canvas.getContext('2d')?.putImageData(imageData, 0, 0)
  } else {
    const sprite = document.createElement('canvas')
    sprite.width = width
    sprite.height = height
    sprite.getContext('2d')?.putImageData(imageData, 0, 0)
    mountFirArt(canvas, sprite, signal, followsCursor)
  }
}

function mountFirArt(canvas: HTMLCanvasElement, art: HTMLCanvasElement | ImageBitmap, signal: AbortSignal, followsCursor: () => boolean): void {
  const ctx = canvas.getContext('2d')
  if (!ctx) return
  const source = document.createElement('canvas')
  const w = art.width
  const h = art.height
  source.width = w
  source.height = h
  source.getContext('2d')?.drawImage(art, 0, 0)
  const gutter = Math.ceil(w * 0.1)
  canvas.width = w + gutter * 2
  canvas.height = h
  ctx.drawImage(source, gutter, 0)

  let frame = 0
  let bend = 0
  let target = 0
  let moved = 0
  let lastFrame = 0
  let brushX = 0
  let brushY = 0
  const paint = (now: number): void => {
    frame = 0
    const dt = lastFrame ? Math.min((now - lastFrame) / 1000, 0.06) : 0.016
    lastFrame = now
    const age = (now - moved) / 1000
    if (age > 0.18 || !followsCursor()) target = 0
    bend += (target - bend) * Math.min(dt * 16, 1)
    ctx.clearRect(0, 0, canvas.width, h)
    ctx.save()
    ctx.transform(1, 0, -bend / (h * 0.9), 1, gutter + bend, 0)
    ctx.drawImage(source, 0, 0)
    ctx.restore()
    if (age < 0.44 && followsCursor()) {
      ctx.fillStyle = '#edf9ff'
      ctx.globalAlpha = 1 - age / 0.44
      for (let i = 0; i < 10; i++) {
        const x = brushX + Math.sin(i * 2.4) * age * w * 0.32
        const y = brushY + age * h * (0.25 + 0.07 * (i % 4))
        ctx.beginPath()
        ctx.arc(x, y, w * (0.007 + (i % 3) * 0.002), 0, Math.PI * 2)
        ctx.fill()
      }
      ctx.globalAlpha = 1
    }
    if (Math.abs(bend) > 0.1 || age < 0.44) {
      frame = requestAnimationFrame(paint)
    } else {
      lastFrame = 0
    }
  }
  const pointer = ({ clientX, clientY }: PointerEvent): void => {
    if (!followsCursor() || document.hidden) return
    const rect = canvas.getBoundingClientRect()
    const x = ((clientX - rect.x) / rect.width) * canvas.width
    const y = ((clientY - rect.y) / rect.height) * h
    const center = canvas.width / 2
    if (y < h * 0.12 || y > h * 0.93 || Math.abs(x - center) > w * (0.10 + 0.38 * y / h)) return
    target = (center - x) * 0.25
    brushX = x
    brushY = y
    moved = performance.now()
    if (!frame) frame = requestAnimationFrame(paint)
  }
  window.addEventListener('pointermove', pointer, { passive: true })
  signal.addEventListener('abort', () => {
    cancelAnimationFrame(frame)
    window.removeEventListener('pointermove', pointer)
  }, { once: true })
}

export async function mountWeatherCanvas(
  canvas: HTMLCanvasElement,
  readSettings: () => { settings: WeatherSettings; clearCount: number },
  signal: AbortSignal
): Promise<void> {
  const context = canvas.getContext('2d')
  if (!context) throw new Error('Не удалось открыть слой погоды')
  const wasm = (await WebAssembly.instantiate(await loadEngine())).exports as WeatherEngine
  if (signal.aborted) return

  let width = 0
  let height = 0
  let scale = 0
  let engine = 0
  let frame = 0
  let previous = 0
  let clearCount = readSettings().clearCount
  let lastPointer: WeatherPoint | null = null
  let season: WeatherHoliday = 'none'
  let seasonTime = 0
  let date = new Date()
  let nextDateCheck = 0

  const resize = (): void => {
    const w = canvas.clientWidth
    const h = canvas.clientHeight
    if (w < 1 || h < 1) return
    const nextScale = Math.min(window.devicePixelRatio || 1, 1.5, 2450 / Math.max(w, h))
    if (w === width && h === height && scale === nextScale) return
    if (engine) wasm.weather_free(engine)
    width = w
    height = h
    scale = nextScale
    canvas.width = Math.round(width * scale)
    canvas.height = Math.round(height * scale)
    context.setTransform(scale, 0, 0, scale, 0, 0)
    engine = wasm.weather_new(width, height, Math.floor(Math.random() * 0xffffffff))
  }
  const pointer = ({ clientX: x, clientY: y }: PointerEvent): void => {
    lastPointer = { x, y }
  }
  const pointerOut = (event: PointerEvent): void => {
    if (!event.relatedTarget) lastPointer = null
  }
  const paint = (offset: number, length: number): void => {
    const particles = new Float32Array(wasm.memory.buffer, offset, length * PARTICLE_FLOATS)
    for (let i = 0; i < particles.length; i += PARTICLE_FLOATS) {
      paintParticle(context, particles[i + 5], particles[i], particles[i + 1], particles[i + 2], particles[i + 3], particles[i + 4])
    }
  }
  const draw = (now: number): void => {
    frame = requestAnimationFrame(draw)
    if (!engine) return
    const { settings, clearCount: requestedClear } = readSettings()
    if (!settings.maxPerformance && now - previous < 30) return
    if (requestedClear !== clearCount) {
      wasm.weather_reset(engine)
      clearCount = requestedClear
    }
    const dt = Math.min(0.06, (now - (previous || now)) / 1000)
    previous = now
    if (settings.seasonalAuto && now >= nextDateCheck) {
      date = new Date()
      nextDateCheck = now + 1000
    }
    const mode = WEATHER_MODES.indexOf(settings.mode)
    const holiday = activeHoliday(settings, date)
    if (season !== holiday) {
      season = holiday
      seasonTime = 0
    }
    seasonTime = (seasonTime + dt) % 24
    const at = settings.cursor ? lastPointer : null
    const flags = Number(settings.accumulate) | (Number(settings.melt) << 1) | (Number(Boolean(at)) << 2)
    const count = wasm.weather_step(engine, dt, mode, settings.intensity, flags, at?.x ?? 0, at?.y ?? 0)
    context.clearRect(0, 0, width, height)
    context.globalAlpha = settings.opacity / 100
    if (holiday === 'newYear' && settings.fireworks) {
      const offset = wasm.weather_spark_buffer()
      wasm.weather_sparks(seasonTime, offset)
      const points = new Float32Array(wasm.memory.buffer, offset, wasm.weather_spark_count() * 4)
      for (let i = 0; i < points.length; i += 4) {
        if (points[i + 2] === 0) continue
        context.globalAlpha = points[i + 2] * settings.opacity / 100
        context.fillStyle = SPARK_COLORS[points[i + 3]]
        context.beginPath()
        context.arc(points[i] * width, points[i + 1] * height, 1.65, 0, Math.PI * 2)
        context.fill()
      }
      context.globalAlpha = settings.opacity / 100
    }
    paint(wasm.weather_particles(engine), count)
    const powder = wasm.weather_powder_count(engine)
    if (powder > 0) paint(wasm.weather_powder(engine), powder)
    if (settings.accumulate && mode !== 2) {
      const snow = new Float32Array(wasm.memory.buffer, wasm.weather_ground(engine), Math.ceil(width / GRAIN))
      context.globalAlpha *= 0.72
      context.fillStyle = (COLORS[mode] ?? COLORS[0])[0]
      context.beginPath()
      context.moveTo(0, height)
      for (let i = 0; i < snow.length; i++) {
        const x = i * GRAIN
        context.quadraticCurveTo(x + GRAIN / 2, height - snow[i], Math.min(width, x + GRAIN), height - (snow[i] + (snow[i + 1] ?? 0)) / 2)
      }
      context.lineTo(width, height)
      context.closePath()
      context.fill()
    }
  }
  const visibility = (): void => {
    cancelAnimationFrame(frame)
    previous = 0
    if (!document.hidden) frame = requestAnimationFrame(draw)
  }
  const observer = new ResizeObserver(resize)
  observer.observe(canvas)
  resize()
  visibility()
  window.addEventListener('pointermove', pointer, { passive: true })
  window.addEventListener('pointerout', pointerOut, { passive: true })
  document.addEventListener('visibilitychange', visibility)
  signal.addEventListener('abort', () => {
    observer.disconnect()
    document.removeEventListener('visibilitychange', visibility)
    window.removeEventListener('pointermove', pointer)
    window.removeEventListener('pointerout', pointerOut)
    cancelAnimationFrame(frame)
    if (engine) wasm.weather_free(engine)
  }, { once: true })
}
