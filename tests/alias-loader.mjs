import { existsSync } from 'node:fs'
import { dirname, resolve as resolvePath } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const projectRoot = dirname(dirname(fileURLToPath(import.meta.url)))

const resolveAliasTarget = (specifier) => {
  if (!specifier.startsWith('~/')) return undefined

  const rawPath = resolvePath(projectRoot, specifier.slice(2))
  const candidates = [
    rawPath,
    `${rawPath}.ts`,
    `${rawPath}.mjs`,
    `${rawPath}.js`,
    resolvePath(rawPath, 'index.ts'),
    resolvePath(rawPath, 'index.mjs'),
    resolvePath(rawPath, 'index.js'),
  ]

  return candidates.find(candidate => existsSync(candidate))
}

export async function resolve(specifier, context, nextResolve) {
  const aliasTarget = resolveAliasTarget(specifier)

  if (aliasTarget) {
    return {
      shortCircuit: true,
      url: pathToFileURL(aliasTarget).href,
    }
  }

  return nextResolve(specifier, context)
}
