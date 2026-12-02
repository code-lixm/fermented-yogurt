import { ipcMain } from 'electron'
import type { HubService } from './hubService'

/** What the app tells the renderer about the hub. */
export type HubStatus = {
  /** the hub is running */
  running: boolean
  /** other devices on the network may reach it */
  allowed: boolean
  /** the port it listens on */
  port: number
  /** the address another device can use */
  url: string
}

/** The pairing: the address and the token a second device needs. */
export type HubPairing = { url: string; token: string }

/**
 * How the app starts and stops the hub. The app owns the parts the hub needs (the store, the notes, the
 * recording); the IPC only asks for them.
 */
export type HubControl = {
  /** the hub that is running now, if there is one */
  current(): HubService | undefined
  /** start it; `allowed` says whether other devices on the network may reach it */
  start(allowed: boolean): Promise<HubService>
  /** stop it */
  stop(): Promise<void>
}

/**
 * Settings → the hub: other devices on the network can ask questions and start recordings.
 *
 * The token is handed out here and nowhere else. It is long, it never changes by itself and it is not written
 * in the clear on the wire, so a device that has it is a device the user let in.
 */
export const hookHub = (control: HubControl): void => {
  ipcMain.handle('hub:status', (): HubStatus => {
    const hub = control.current()
    return {
      running: !!hub,
      allowed: hub?.config.allowed ?? false,
      port: hub?.port ?? 0,
      url: hub?.url ?? '',
    }
  })

  ipcMain.handle('hub:pair', (): HubPairing => {
    const hub = control.current()
    return { url: hub?.url ?? '', token: hub?.config.token ?? '' }
  })

  ipcMain.handle('hub:setAllowed', async (_e, allowed: unknown): Promise<HubStatus> => {
    const on = allowed === true
    // the hub restarts because it changes the address it listens on
    await control.stop()
    const hub = await control.start(on)
    return { running: true, allowed: hub.config.allowed, port: hub.port, url: hub.url }
  })
}
