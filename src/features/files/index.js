import { execFile } from 'node:child_process'
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { log } from '../../core/log.js'

const run = promisify(execFile)
const LIMITS = { timeout: 60_000, maxBuffer: 5 * 1024 * 1024 }
const ENOUGH_TEXT = 60

/** The first pages of a PDF as text. Empty for a scan. Needs the poppler-utils package. */
export async function pdfText(path) {
  try {
    const { stdout } = await run('pdftotext', ['-l', '10', '-enc', 'UTF-8', path, '-'], LIMITS)
    const text = stdout.replace(/\s+\n/g, '\n').replace(/[ \t]+/g, ' ').trim()
    return text.length >= ENOUGH_TEXT ? text.slice(0, 8000) : ''
  } catch (error) {
    log('Could not read a PDF:', error.code === 'ENOENT' ? 'pdftotext is missing. Install poppler-utils.' : 'the file may be broken or locked.')
    return ''
  }
}

/** The first page of a scanned PDF as a JPEG, for the model to look at. */
export async function pdfPicture(path) {
  const folder = await mkdtemp(join(tmpdir(), 'voxter-'))
  try {
    await run('pdftoppm', ['-jpeg', '-r', '110', '-l', '1', path, join(folder, 'page')], LIMITS)
    const [page] = await readdir(folder)
    return page ? await readFile(join(folder, page)) : undefined
  } catch {
    return undefined
  } finally {
    await rm(folder, { recursive: true, force: true })
  }
}
