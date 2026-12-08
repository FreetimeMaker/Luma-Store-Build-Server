#!/usr/bin/env node
import { randomUUID } from 'node:crypto'
import { realpathSync } from 'node:fs'
import { mkdir, rename, rm, writeFile } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { loadEnvFile } from 'node:process'
import { pathToFileURL } from 'node:url'
import { createSource } from './catalog.js'
import { buildRepository } from './repository.js'

const usage = `Usage:
  luma-store build [output-file]  Build the catalog (default: dist/catalog.json)

  luma-store build-repo <manifest.json> [output-dir]
                                 Build a self-hosted Android, Windows and Linux catalog (default: dist/repo)
  luma-store --help               Show this help`

export async function run(
    args,
    { env = process.env, source, print = console.log } = {}
) {
    const [command, value, ...extra] = args
    if (
        args.length === 0 ||
        (args.length === 1 && ['--help', '-h', 'help'].includes(command))
    ) {
        print(usage)
        return
    }

    if (
        command === 'build-repo' &&
        value &&
        !value.startsWith('-') &&
        extra.length <= 1 &&
        (extra.length === 0 || (extra[0] && !extra[0].startsWith('-')))
    ) {
        const directory = resolve(extra[0] ?? 'dist/repo')
        const count = await buildRepository(value, directory)
        print(`Built ${directory} (${count} apps)`)
        return
    }

    if (
        command !== 'build' ||
        extra.length ||
        (value !== undefined && (!value || value.startsWith('-')))
    ) {
        throw new Error(`Invalid arguments.\n${usage}`)
    }

    const file = resolve(value ?? (env.CATALOG_FILE || 'dist/catalog.json'))
    const temporary = `${file}.${randomUUID()}.tmp`
    const catalog = await (source ?? createSource(env)).build()
    await mkdir(dirname(file), { recursive: true })
    try {
        await writeFile(temporary, `${JSON.stringify(catalog, null, 4)}\n`, {
            flag: 'wx',
        })
        await rename(temporary, file)
    } finally {
        await rm(temporary, { force: true })
    }
    print(`Built ${file} (${catalog.apps.length} apps)`)
}

if (
    process.argv[1] &&
    import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href
) {
    try {
        try {
            loadEnvFile()
        } catch (error) {
            if (error.code !== 'ENOENT') throw error
        }
        await run(process.argv.slice(2))
    } catch (error) {
        console.error(error.message)
        process.exitCode = 1
    }
}
