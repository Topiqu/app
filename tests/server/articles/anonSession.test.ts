import { describe, expect, it } from 'vitest'
import { readdirSync, readFileSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'

const serverFiles = (directory: string): string[] =>
  readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name)
    return entry.isDirectory() ? serverFiles(path) : entry.name.endsWith('.ts') ? [path] : []
  })

describe('anonymous visitor identity', () => {
  // Endpoints drifting apart is what let a like be stored under one identity and read under another.
  it('leaves every touch of the cookie to the shared util', () => {
    const direct = serverFiles(resolve(process.cwd(), 'server'))
      .filter((path) => !path.endsWith(join('utils', 'anonSession.ts')))
      .filter((path) => /(?:get|set)Cookie\(\s*event,\s*'anon_session'/.test(readFileSync(path, 'utf8')))
      .map((path) => relative(process.cwd(), path))

    expect(direct).toEqual([])
  })
})
