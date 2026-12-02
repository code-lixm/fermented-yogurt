import { utilityProcess } from 'electron'
import { UtilityEngine as CoreUtilityEngine, type EngineProcess, type EngineSpawner } from '@fermented-yogurt/core/engine/engine'

/**
 * The app starts the notes worker as an Electron utility process: it has a name in the task manager, and it goes
 * down with the app. The core can start the same worker as a plain node child (a container has no electron), so
 * how the worker is started is a choice that belongs to the caller.
 */
const spawnUtility: EngineSpawner = (workerPath, env) =>
  utilityProcess.fork(workerPath, [], {
    serviceName: 'Fermented Yogurt Notes',
    ...(env ? { env } : {}),
  }) as unknown as EngineProcess

export class UtilityEngine extends CoreUtilityEngine {
  constructor(workerPath: string, opts?: ConstructorParameters<typeof CoreUtilityEngine>[1]) {
    super(workerPath, { ...opts, spawn: spawnUtility })
  }
}

export * from '@fermented-yogurt/core/engine/engine'
