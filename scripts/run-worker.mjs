// Launches the Python media worker from the project venv (Windows-first, cross-platform).
import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const workerDir = path.join(root, 'worker')
const python = process.platform === 'win32'
  ? path.join(workerDir, '.venv', 'Scripts', 'python.exe')
  : path.join(workerDir, '.venv', 'bin', 'python')

if (!existsSync(python)) {
  console.error(`[worker] venv not found at ${python}`)
  console.error('[worker] Create it: python -m venv worker/.venv && worker\\.venv\\Scripts\\pip install -r worker/requirements.txt')
  process.exit(1)
}

const child = spawn(python, ['-u', '-m', 'kv_worker'], { cwd: workerDir, stdio: 'inherit' })
const stop = () => child.kill()
process.on('SIGINT', stop)
process.on('SIGTERM', stop)
child.on('exit', (code) => process.exit(code ?? 0))
