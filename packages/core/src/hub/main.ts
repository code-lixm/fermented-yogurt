import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { randomBytes } from 'node:crypto'
import { startStandaloneHub } from './standalone'
import { openAiProvider } from '../provider/openai'

/**
 * The hub of a container.
 *
 * Everything it needs comes from the environment, so the same image runs on a NAS, on a small server or on a
 * laptop. The token is written next to the data, so the person who owns the box can read it and give it to a
 * device; without a token in the environment a new one is made.
 */

const root = process.env.FERMENTED_YOGURT_DATA ?? '/data'
const port = Number(process.env.FERMENTED_YOGURT_HUB_PORT ?? 8080)
const webdavPort = Number(process.env.FERMENTED_YOGURT_WEBDAV_PORT ?? 8081)

const tokenFile = join(root, 'hub-token')

const token = (): string => {
  const fromEnv = process.env.FERMENTED_YOGURT_HUB_TOKEN
  if (fromEnv) return fromEnv
  try {
    const known = readFileSync(tokenFile, 'utf8').trim()
    if (known.length >= 32) return known
  } catch {
    // no token yet
  }
  const fresh = randomBytes(24).toString('hex')
  mkdirSync(root, { recursive: true })
  writeFileSync(tokenFile, fresh, 'utf8')
  return fresh
}

const provider = (): ReturnType<typeof openAiProvider> | undefined => {
  const baseUrl = process.env.FERMENTED_YOGURT_MODEL_BASE_URL
  const apiKey = process.env.FERMENTED_YOGURT_MODEL_API_KEY
  if (!baseUrl) return undefined
  return openAiProvider({
    id: 'model',
    label: process.env.FERMENTED_YOGURT_MODEL_LABEL ?? 'The model server',
    baseUrl,
    apiKey,
    model: process.env.FERMENTED_YOGURT_MODEL_NAME,
    capabilities: ['chat'],
  })
}

const main = async (): Promise<void> => {
  try {
    mkdirSync(root, { recursive: true })
  } catch (e) {
    console.error(`the data folder ${root} could not be made (${(e as Error).message}). Set FERMENTED_YOGURT_DATA to a folder you can write to.`)
    process.exit(1)
  }
  const hub = await startStandaloneHub({
    root,
    token: token(),
    port,
    host: '0.0.0.0',
    provider: provider(),
    webdav: {
      port: webdavPort,
      username: process.env.FERMENTED_YOGURT_WEBDAV_USER,
      password: process.env.FERMENTED_YOGURT_WEBDAV_PASSWORD,
    },
  })
  console.log(`the hub listens on ${hub.port}`)
  console.log(`the meetings are served over WebDAV on ${hub.webdav?.port ?? 0} (${root})`)
  console.log('the token is in', tokenFile)
  const stop = async (): Promise<void> => {
    await hub.close()
    process.exit(0)
  }
  process.on('SIGINT', () => void stop())
  process.on('SIGTERM', () => void stop())
}

main().catch((e) => {
  console.error('the hub did not start', e)
  process.exit(1)
})
