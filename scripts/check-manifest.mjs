#!/usr/bin/env node
// L0 manifest gate: checks templates/*/manifest.json against the @visel/core template pack
// convention (manifest v1, instructions, assetsDir, size limits, supported dataSchema keywords),
// validates example data against dataSchema, and rejects banned filler copy.

import { readdirSync, readFileSync, statSync, existsSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { isDeepStrictEqual } from 'node:util'

const repo = resolve(fileURLToPath(new URL('..', import.meta.url)))
const MANIFEST_KEYS = new Set(['v', 'id', 'name', 'description', 'tags', 'languages', 'instructions', 'assetsDir', 'files', 'dataSchema', 'requiresCapabilities'])
// Mirrors @visel/core schema.ts supportedKeywords.
const SCHEMA_KEYWORDS = new Set(['type', 'required', 'properties', 'additionalProperties', 'items', 'enum', 'const', 'minimum', 'maximum', 'minLength', 'maxLength', 'pattern', 'title', 'description', 'default', '$schema', '$id', 'examples'])
const KEY = /^[a-z0-9][a-z0-9_-]{0,63}$/
const LANG = /^[a-zA-Z]{2,8}(-[a-zA-Z0-9]{1,8})*$/
const FILE = /^\/?(?!\s)(?!__[Vv][Ii][Ss][Ee][Ll]__(?:\/|$))(?!(?:\.\.?|__proto__)(?:\/|$))[^/%?#\\\x00-\x1f]+(?:\/(?!(?:\.\.?|__proto__)(?:\/|$))[^/%?#\\\x00-\x1f]+)*(?<!\s)$/
const MAX_MANIFEST = 256 * 1024
const MAX_INSTRUCTIONS = 64 * 1024
const MAX_ASSETS = 16 * 1024 * 1024
export const BANNED = [
  '自包含单文件', '无外部依赖', '亮/暗双主题', 'Zero External Dependencies', 'Powered by AI', 'Interactive Review Workbench',
  'Modern Responsive UI', 'AI-powered', 'Seamless', 'Blazing', 'world-class', 'cutting-edge', 'next-generation',
]

/** Throwing validator compiled from a JSON schema using @visel/core's supported subset. */
export function compileSchema(schema, path = 'dataSchema') {
  if (typeof schema === 'boolean') return () => schema
  if (!schema || typeof schema !== 'object' || Array.isArray(schema)) throw new Error(`${path}: schema must be an object`)
  for (const key of Object.keys(schema)) if (!SCHEMA_KEYWORDS.has(key)) throw new Error(`${path}: unsupported keyword "${key}"`)
  const pattern = schema.pattern === undefined ? undefined : new RegExp(schema.pattern, 'u')
  const properties = new Map(Object.entries(schema.properties ?? {}).map(([k, child]) => [k, compileSchema(child, `${path}.properties.${k}`)]))
  const extra = schema.additionalProperties === undefined ? undefined : compileSchema(schema.additionalProperties, `${path}.additionalProperties`)
  const items = schema.items === undefined ? undefined : compileSchema(schema.items, `${path}.items`)
  return value => {
    if (value === undefined) return false
    if (schema.type === 'integer') { if (!Number.isInteger(value)) return false }
    else if (schema.type && schema.type !== (value === null ? 'null' : Array.isArray(value) ? 'array' : typeof value)) return false
    if (Object.hasOwn(schema, 'const') && !isDeepStrictEqual(schema.const, value)) return false
    if (schema.enum && !schema.enum.some(option => isDeepStrictEqual(option, value))) return false
    if (typeof value === 'number') {
      if (!Number.isFinite(value) || (schema.minimum !== undefined && value < schema.minimum) || (schema.maximum !== undefined && value > schema.maximum)) return false
    } else if (typeof value === 'string') {
      const length = [...value].length
      if ((schema.minLength !== undefined && length < schema.minLength) || (schema.maxLength !== undefined && length > schema.maxLength) || (pattern && !pattern.test(value))) return false
    } else if (Array.isArray(value)) {
      if (items && !value.every(items)) return false
    } else if (value !== null && typeof value === 'object') {
      if (schema.required?.some(k => !Object.hasOwn(value, k))) return false
      for (const [k, item] of Object.entries(value)) {
        const validate = properties.get(k) ?? extra
        if (validate && !validate(item)) return false
      }
    }
    return true
  }
}

function walk(dir) {
  const out = []
  for (const name of readdirSync(dir).sort()) {
    const full = join(dir, name)
    const stat = statSync(full)
    if (stat.isDirectory()) out.push(...walk(full))
    else out.push({ full, size: stat.size })
  }
  return out
}

/** @param {string} packDir @returns {{ errors: string[], manifest: any, assets: { full: string, size: number }[], validate?: (v: any) => boolean }} */
export function checkPack(packDir) {
  const errors = []
  const fail = message => errors.push(message)
  const manifestPath = join(packDir, 'manifest.json')
  if (!existsSync(manifestPath)) return { errors: ['manifest.json missing'], manifest: null, assets: [] }
  const bytes = readFileSync(manifestPath)
  if (bytes.length > MAX_MANIFEST) fail('manifest.json exceeds 256 KiB')
  let manifest
  try { manifest = JSON.parse(bytes.toString('utf8')) } catch { return { errors: ['manifest.json is not valid JSON'], manifest: null, assets: [] } }
  for (const key of Object.keys(manifest)) if (!MANIFEST_KEYS.has(key)) fail(`unknown manifest key "${key}"`)
  if (manifest.v !== 1) fail('v must be 1')
  if (typeof manifest.id !== 'string' || !KEY.test(manifest.id)) fail('id must match ^[a-z0-9][a-z0-9_-]{0,63}$')
  if (typeof manifest.name !== 'string' || !manifest.name.trim() || manifest.name.length > 160) fail('name must be 1-160 chars')
  if (typeof manifest.description !== 'string' || !manifest.description.trim() || manifest.description.length > 512) fail('description must be 1-512 chars')
  if (manifest.tags !== undefined) {
    if (!Array.isArray(manifest.tags) || manifest.tags.length > 32 || new Set(manifest.tags).size !== manifest.tags.length) fail('tags must be ≤32 unique strings')
    else for (const tag of manifest.tags) if (typeof tag !== 'string' || !tag.trim() || tag.length > 64) fail(`invalid tag "${tag}"`)
  }
  if (manifest.languages !== undefined && (!Array.isArray(manifest.languages) || !manifest.languages.every(l => LANG.test(l)))) fail('languages must be BCP 47 tags')
  for (const field of ['instructions', 'assetsDir']) {
    const value = manifest[field]
    if (value !== undefined && (typeof value !== 'string' || !FILE.test(value) || value.split('/')[0] === 'manifest.json')) fail(`${field} is not a valid pack path`)
  }
  if (manifest.instructions) {
    const file = join(packDir, manifest.instructions)
    if (!existsSync(file) || !statSync(file).isFile()) fail('instructions file missing')
    else {
      const text = readFileSync(file)
      if (text.length > MAX_INSTRUCTIONS) fail('instructions exceed 64 KiB')
      try { new TextDecoder('utf-8', { fatal: true }).decode(text) } catch { fail('instructions are not UTF-8') }
    }
  }
  const assetsRoot = manifest.assetsDir ? join(packDir, manifest.assetsDir) : packDir
  let assets = []
  if (!existsSync(assetsRoot) || !statSync(assetsRoot).isDirectory()) fail('assetsDir is not a directory')
  else {
    assets = walk(assetsRoot).filter(a => a.full !== manifestPath && a.full !== join(packDir, manifest.instructions ?? '\0'))
    const names = assets.map(a => relative(assetsRoot, a.full).split('\\').join('/'))
    for (const name of names) if (!FILE.test(name)) fail(`asset path not allowed by Visel: ${name}`)
    if (!names.includes('index.html')) fail('assets must contain index.html')
    const total = assets.reduce((n, a) => n + a.size, 0)
    if (total > MAX_ASSETS) fail('assets exceed 16 MiB')
  }
  if (manifest.requiresCapabilities !== undefined) {
    if (!Array.isArray(manifest.requiresCapabilities)) fail('requiresCapabilities must be an array')
    else for (const hint of manifest.requiresCapabilities) {
      if (!hint || !KEY.test(hint.provider)) fail('requiresCapabilities provider must be a key')
      if (hint?.methods !== undefined && (!Array.isArray(hint.methods) || !hint.methods.length || new Set(hint.methods).size !== hint.methods.length)) fail('requiresCapabilities methods must be unique and non-empty')
    }
  }
  let validate
  if (manifest.dataSchema !== undefined) {
    try { validate = compileSchema(manifest.dataSchema) } catch (error) { fail(error instanceof Error ? error.message : String(error)) }
  }
  return { errors, manifest, assets, validate }
}

/** @param {string[]} files */
export function findBanned(files) {
  const hits = []
  for (const file of files) {
    const text = readFileSync(file, 'utf8')
    for (const phrase of BANNED) if (text.toLowerCase().includes(phrase.toLowerCase())) hits.push(`${relative(repo, file)}: "${phrase}"`)
  }
  return hits
}

async function main() {
  const templates = join(repo, 'templates')
  const fixtures = await import(pathToFileURL(join(repo, 'tests/fixtures/data.mjs')).href)
  let failed = false
  for (const name of readdirSync(templates).sort()) {
    const dir = join(templates, name)
    if (!statSync(dir).isDirectory()) continue
    const { errors, assets, validate, manifest } = checkPack(dir)
    if (validate) {
      for (const key of ['compact', 'large', 'batch', 'spec', 'lazy']) if (!validate(fixtures[key])) errors.push(`example "${key}" does not match dataSchema`)
      if (validate(undefined)) errors.push('dataSchema must reject missing data')
    }
    const copy = [...assets.map(a => a.full).filter(f => /\.(html|js|css)$/.test(f)), join(dir, manifest?.instructions ?? 'instructions.md'), join(repo, 'README.md')].filter(existsSync)
    errors.push(...findBanned(copy).map(hit => `banned copy ${hit}`))
    if (errors.length) {
      failed = true
      console.error(`templates/${name}: ${errors.length} problem(s)`)
      for (const e of errors) console.error(`  - ${e}`)
    } else {
      const kib = assets.reduce((n, a) => n + a.size, 0) / 1024
      console.log(`templates/${name}: ok (${assets.length} assets, ${kib.toFixed(1)} KiB)`)
    }
  }
  process.exit(failed ? 1 : 0)
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main()
