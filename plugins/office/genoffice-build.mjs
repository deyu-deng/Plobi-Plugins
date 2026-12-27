#!/usr/bin/env node
/**
 * Reproducible build script for `plugins/office`'s embedded GenOffice engine.
 *
 * Bundles `@genoffice/pptx-engine`, `@genoffice/pptx-render`, and
 * `@genoffice/docx-engine` from `plugins/office/.genoffice/src` into a single
 * self-contained Node CJS module at `plugins/office/.genoffice/dist/engine.cjs`
 * (zero Electron binary required).
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { createRequire } from 'node:module'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const srcRoot = path.join(__dirname, '.genoffice', 'src')
const entryFile = path.join(__dirname, 'genoffice-engine-entry.mjs')
const outDir = path.join(__dirname, '.genoffice', 'dist')
const outFile = path.join(outDir, 'engine.cjs')

if (!fs.existsSync(path.join(srcRoot, 'package.json'))) {
  console.error(`[genoffice-build] Missing GenOffice source at ${srcRoot}`)
  console.error('Clone it first: git clone --depth 1 https://github.com/genspark-ai/genoffice.git plugins/office/.genoffice/src')
  process.exit(1)
}

const require = createRequire(path.join(srcRoot, 'package.json'))
const esbuild = require('esbuild')

fs.mkdirSync(outDir, { recursive: true })

function resolveExportTarget(target) {
  if (typeof target === 'string') return target
  if (target && typeof target === 'object') {
    for (const key of ['default', 'import', 'types']) {
      const resolved = resolveExportTarget(target[key])
      if (resolved) return resolved
    }
  }
  return null
}

function resolveGenofficePackage(pkg, subpath) {
  const pkgDir = path.join(srcRoot, 'packages', pkg)
  if (!fs.existsSync(pkgDir)) return null

  const exportKey = subpath ? `./${subpath}` : '.'
  const pkgJsonPath = path.join(pkgDir, 'package.json')
  if (fs.existsSync(pkgJsonPath)) {
    const pkgJson = JSON.parse(fs.readFileSync(pkgJsonPath, 'utf8'))
    const exportsField = pkgJson.exports
    if (exportsField && typeof exportsField === 'object') {
      const rawTarget =
        exportKey in exportsField
          ? exportsField[exportKey]
          : !subpath && !Object.keys(exportsField).some((k) => k.startsWith('.'))
            ? exportsField
            : null
      const targetRel = resolveExportTarget(rawTarget)
      if (targetRel) {
        const candidate = path.resolve(pkgDir, targetRel)
        if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
          return candidate
        }
      }
    }
  }

  const fallbacks = subpath
    ? [
        path.join(pkgDir, 'src', `${subpath}.ts`),
        path.join(pkgDir, 'src', subpath, 'index.ts'),
        path.join(pkgDir, `${subpath}.ts`),
      ]
    : [
        path.join(pkgDir, 'src', 'index.ts'),
        path.join(pkgDir, 'index.ts'),
      ]

  for (const candidate of fallbacks) {
    if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
      return candidate
    }
  }
  return null
}

const genofficeWorkspacePlugin = {
  name: 'genoffice-workspace-resolve',
  setup(build) {
    build.onResolve({ filter: /^@genoffice\/([^/]+)(?:\/(.+))?$/ }, (args) => {
      const match = /^@genoffice\/([^/]+)(?:\/(.+))?$/.exec(args.path)
      if (!match) return null
      const [, pkg, subpath] = match
      const resolved = resolveGenofficePackage(pkg, subpath)
      if (resolved) {
        return { path: resolved }
      }
      return null
    })
  },
}

const start = Date.now()
await esbuild.build({
  entryPoints: [entryFile],
  bundle: true,
  platform: 'node',
  target: 'node20',
  format: 'cjs',
  outfile: outFile,
  sourcemap: false,
  logLevel: 'info',
  // Keep Node built-ins external; everything else (jszip, fast-xml-parser, opentype.js, etc.) bundled in.
  external: ['node:*'],
  plugins: [genofficeWorkspacePlugin],
})

const stat = fs.statSync(outFile)
console.log(
  `[genoffice-build] Built ${path.relative(__dirname, outFile)} (${(stat.size / (1024 * 1024)).toFixed(2)} MB) in ${Date.now() - start} ms`
)
