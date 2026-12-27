import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { BANNED, checkPack, compileSchema, findBanned, validateChrome } from '../../scripts/check-manifest.mjs'
import { batch, compact, large, lazy, spec } from '../fixtures/data.mjs'

const pack = join(import.meta.dirname, '../../templates/code-review')

describe('manifest', () => {
  const { errors, manifest, assets, validate } = checkPack(pack)

  it('follows the @visel/core template pack convention', () => {
    expect(errors).toEqual([])
    expect(manifest).toMatchObject({ v: 1, id: 'code-review', instructions: 'instructions.md', assetsDir: 'assets' })
    expect(assets.map(a => a.full.slice(join(pack, 'assets').length + 1))).toContain('index.html')
  })

  it('accepts every example and rejects missing or malformed data', () => {
    for (const data of [compact, large, batch, spec, lazy]) expect(validate!(data)).toBe(true)
    expect(validate!(undefined)).toBe(false)
    expect(validate!({ pr: { files: [] } })).toBe(false)
    expect(validate!({ pr: { title: 't', files: [{ path: 'a', tier: 'urgent' }] } })).toBe(false)
    expect(validate!({ pr: { title: 't', files: [], findings: [{ title: 'x', severity: 'critical' }] } })).toBe(false)
  })

  it('rejects schema keywords @visel/core does not support', () => {
    expect(() => compileSchema({ oneOf: [] })).toThrow('unsupported keyword "oneOf"')
    expect(() => compileSchema({ properties: { a: { $ref: '#/x' } } })).toThrow('dataSchema.properties.a')
  })

  it('advertises optional capabilities only from the locked contracts', () => {
    expect(manifest.requiresCapabilities).toEqual([
      { provider: 'visel-git', methods: ['git.diff', 'git.show'] },
      { provider: 'visel-fs', methods: ['fs.read'] },
    ])
  })

  it('references only assets that exist and loads modules by absolute pack paths', () => {
    const html = readFileSync(join(pack, 'assets/index.html'), 'utf8')
    for (const ref of html.matchAll(/(?:href|src)="\/([^"]+)"/g)) {
      expect(assets.some(a => a.full.endsWith(ref[1]))).toBe(true)
    }
  })

  it('declares bounded outer chrome aligned with tokens.css and rejects unsafe chrome', () => {
    expect(manifest.chrome).toMatchObject({
      border: 'none',
      light: { surface: '#f4f5f7', sidebar: '#ffffff', ink: '#161a21', accent: '#2d6ae8', onScroll: { borderColor: 'rgba(17, 24, 39, 0.07)' } },
      dark: { surface: '#0d0f12', sidebar: '#15181e', ink: '#e6e8ec', accent: '#6e9dff', onScroll: { borderColor: 'rgba(255, 255, 255, 0.06)' } },
      solo: { height: 42 },
      dock: { height: 56 },
    })
    const circular: Record<string, unknown> = {}
    circular.self = circular
    for (const bad of [
      { solo: { height: 0 } },
      { dock: { height: 80 } },
      { dock: { overlay: true } },
      { ink: 'transparent' },
      { accent: 'rgba(45, 106, 232, 0.5)' },
      { sidebar: '#ffffff80' },
      { backdropBlur: 30 },
      { onScroll: { threshold: 0, surface: '#000' } },
      { onScroll: { unknownKey: true } },
      { solo: { height: undefined } },
      { light: undefined },
      JSON.parse('{"__proto__":{"polluted":true}}'),
      new Date(),
      circular,
    ]) {
      expect(validateChrome(bad).length, String(bad)).toBeGreaterThan(0)
    }
  })

  it('contains no banned filler copy', () => {
    const files = [...assets.map(a => a.full), join(pack, 'instructions.md'), join(import.meta.dirname, '../../README.md')]
    expect(findBanned(files)).toEqual([])
    expect(BANNED).toContain('Powered by AI')
  })
})
