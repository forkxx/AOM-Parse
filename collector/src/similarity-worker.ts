/** Thread do cálculo de semelhanças (veja similarity-parallel.ts). */
import { parentPort, workerData } from 'node:worker_threads'
import { runBlock, type WorkerInput } from './similarity-parallel.js'

parentPort!.postMessage(runBlock(workerData as WorkerInput))
