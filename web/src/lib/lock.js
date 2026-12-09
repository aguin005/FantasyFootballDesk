/**
 * The PIN lock.
 *
 * The site is static: GitHub Pages publishes the page and a data file, and
 * anyone who knows the address can download both. A PIN screen alone would only
 * hide the page, while the data file stayed readable. So the refresh encrypts
 * the data file with a key made from your PIN, and the app makes the same key
 * from the PIN you type. Without the PIN the published file is noise.
 *
 * The key comes from PBKDF2 with SHA-256 over 600,000 rounds, which takes a
 * phone around half a second, once. The app then keeps the key on the device,
 * so later visits open straight away. The data is compressed and encrypted with
 * AES-GCM, which also tells a wrong key apart: decryption fails rather than
 * returning garbage.
 *
 * Plain Web Crypto, so the same code runs in the browser and in Node 20, where
 * the refresh seals the file.
 */

export const PIN_LENGTH = 6
export const ITERATIONS = 600000

const subtle = () => globalThis.crypto.subtle
const encoder = new TextEncoder()
const decoder = new TextDecoder()

/** True for exactly six digits. */
export function isPin(value) {
  return new RegExp(`^\\d{${PIN_LENGTH}}$`).test(String(value ?? ''))
}

/** True for a data file the refresh sealed with a PIN. */
export function isSealed(data) {
  return data?.sealed === 1 && typeof data.data === 'string' && typeof data.iv === 'string'
}

/**
 * The salt for one site, the same on every run so a device can keep its key
 * from one refresh to the next. Made from the repository's name, so two copies
 * of this app with the same PIN still get different keys.
 */
export async function siteSalt(name) {
  const hash = await subtle().digest('SHA-256', encoder.encode(`league-desk:${name}`))
  return toBase64(new Uint8Array(hash).subarray(0, 16))
}

/** The 256 bit key for a PIN, as raw bytes. Slow on purpose. */
export async function deriveKey(pin, salt, iterations = ITERATIONS) {
  const material = await subtle().importKey('raw', encoder.encode(String(pin)), 'PBKDF2', false, ['deriveBits'])
  const bits = await subtle().deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: fromBase64(salt), iterations }, material, 256)
  return new Uint8Array(bits)
}

/** value, compressed and encrypted with the key for pin. */
export async function seal(value, pin, { salt, iterations = ITERATIONS }) {
  const key = await deriveKey(pin, salt, iterations)
  const iv = globalThis.crypto.getRandomValues(new Uint8Array(12))
  const aes = await subtle().importKey('raw', key, 'AES-GCM', false, ['encrypt'])
  const packed = await gzip(encoder.encode(JSON.stringify(value)))
  const cipher = await subtle().encrypt({ name: 'AES-GCM', iv }, aes, packed)
  return { sealed: 1, kdf: 'PBKDF2-SHA256', iterations, salt, iv: toBase64(iv), data: toBase64(new Uint8Array(cipher)) }
}

/** The value inside a sealed file. Throws when the key is the wrong one. */
export async function open(envelope, key) {
  const aes = await subtle().importKey('raw', key, 'AES-GCM', false, ['decrypt'])
  const plain = await subtle().decrypt({ name: 'AES-GCM', iv: fromBase64(envelope.iv) }, aes, fromBase64(envelope.data))
  return JSON.parse(decoder.decode(await gunzip(new Uint8Array(plain))))
}

/** Opens a sealed file with a PIN, and returns the key too, for keeping. */
export async function openWithPin(envelope, pin) {
  const key = await deriveKey(pin, envelope.salt, envelope.iterations)
  return { value: await open(envelope, key), key }
}

async function gzip(bytes) {
  return new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(new CompressionStream('gzip'))).arrayBuffer())
}

async function gunzip(bytes) {
  return new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer())
}

const CHUNK = 0x8000

export function toBase64(bytes) {
  let text = ''
  for (let start = 0; start < bytes.length; start += CHUNK) text += String.fromCharCode(...bytes.subarray(start, start + CHUNK))
  return btoa(text)
}

export function fromBase64(text) {
  const binary = atob(text)
  const bytes = new Uint8Array(binary.length)
  for (let index = 0; index < binary.length; index++) bytes[index] = binary.charCodeAt(index)
  return bytes
}
