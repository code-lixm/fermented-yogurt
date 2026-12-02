/**
 * The core: everything Fermented Yogurt does without a window.
 *
 * The core is plain Node: it never imports electron, never touches a window and never reaches for the user's
 * documents. That is what lets the same code run inside the desktop app, inside the Docker hub and inside a
 * Tauri shell. Anything that needs a window belongs to the app (app/src/main), not here.
 */
export * from './storage/types'
export * from './storage/local'
export * from './storage/s3'
export * from './storage/sigv4'
export * from './storage/webdav'
export * from './storage/sites'
export * from './storage/merge'
export * from './storage/sync'
export * from './storage/siteState'
export * from './sync/hub'
export * from './provider/types'
export * from './provider/registry'
export * from './provider/openai'
export * from './provider/local'
export * from './protocol/live'
export * from './hub/live'
export * from './hub/server'
export * from './hub/standalone'
export * from './shell/client'
export * from './endpoint/webdavServer'
