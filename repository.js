import { createHash, randomUUID } from 'node:crypto'
import { createReadStream } from 'node:fs'
import {
    constants,
    copyFile,
    mkdir,
    readdir,
    readFile,
    rename,
    rm,
    writeFile,
} from 'node:fs/promises'
import { dirname, extname, join, resolve } from 'node:path'
import { appFields } from './catalog.js'
import { defaultFastlaneText, readFastlane } from './fastlane.js'

const supported = new Set(['Android', 'Windows', 'Linux'])

export async function buildRepository(manifestPath, outputPath) {
    const manifest = JSON.parse(await readFile(manifestPath, 'utf8'))
    const definitions = await readAppDefinitions(
        manifest,
        dirname(manifestPath)
    )
    const base = manifest.base_url == null ? null : new URL(manifest.base_url)
    if (
        base &&
        (base.protocol !== 'https:' ||
            base.username ||
            base.password ||
            base.search ||
            base.hash)
    ) {
        throw new Error(
            'base_url must be a public HTTPS directory URL without credentials, query or fragment'
        )
    }
    if (base && !base.pathname.endsWith('/')) base.pathname += '/'

    const packages = Object.create(null)
    const apps = []
    const seen = new Set()
    const output = resolve(outputPath)
    await mkdir(output, { recursive: true })
    for (const { app, directory } of definitions) {
        const {
            package_name: id,
            version,
            version_code: code,
            apk,
            fastlane_dir: fastlaneDir,
        } = app ?? {}
        if (
            typeof id !== 'string' ||
            !/^[a-zA-Z][a-zA-Z0-9_]*(?:\.[a-zA-Z][a-zA-Z0-9_]*)+$/.test(id) ||
            !Number.isSafeInteger(code) ||
            code <= 0 ||
            typeof version !== 'string' ||
            !version.trim()
        ) {
            throw new Error(
                'Each app needs package_name, version and a positive integer version_code'
            )
        }
        if (seen.has(id)) throw new Error(`Duplicate package: ${id}`)
        seen.add(id)
        if (app.platforms !== undefined && !Array.isArray(app.platforms)) {
            throw new Error(`platforms must be an array: ${id}`)
        }
        const targets = [...(app.platforms ?? [])]
        if (apk !== undefined) targets.push({ platform: 'Android', file: apk })
        if (!targets.length) throw new Error(`No artifacts for ${id}`)
        let translations = {}
        if (fastlaneDir !== undefined) {
            if (
                typeof fastlaneDir !== 'string' ||
                !fastlaneDir.trim() ||
                !targets.some((target) => target?.platform === 'Android')
            ) {
                throw new Error(
                    `fastlane_dir requires a directory path and an Android artifact: ${id}`
                )
            }
            translations = await readFastlane(
                resolve(directory, fastlaneDir),
                code
            )
        }
        const text = (field) =>
            app[field] ?? defaultFastlaneText(translations[field] ?? {})
        const localized = (field) => {
            if (typeof app[field] === 'string') return { 'en-US': app[field] }
            const values = translations[field]
            return values && Object.keys(values).length ? values : undefined
        }
        const name = text('name')
        if (typeof name !== 'string' || !name.trim()) {
            throw new Error(`Set name or provide a Fastlane title.txt: ${id}`)
        }
        const appId = stableId('app', id)
        const platforms = []
        const variants = new Set()
        for (const target of targets) {
            const {
                platform,
                file,
                package_type: type,
                listing_metadata,
                permissions,
                linux_package_base,
            } = target ?? {}
            const ext =
                typeof file === 'string' ? extname(file).toLowerCase() : ''
            if (
                !supported.has(platform) ||
                !/^\.[a-z0-9]+$/.test(ext) ||
                (platform === 'Android' && ext !== '.apk') ||
                (type !== undefined &&
                    (typeof type !== 'string' || !type.trim()))
            ) {
                throw new Error(
                    `Invalid platform artifact for ${id}: expected Android (.apk), Windows or Linux with a file path`
                )
            }
            if (platform !== 'Android' && !base)
                throw new Error(
                    'Set base_url to the HTTPS directory hosting desktop artifacts'
                )
            const packageType = type ?? ext.slice(1)
            const variant = JSON.stringify([platform, packageType])
            if (
                variants.has(variant) ||
                (platform === 'Android' && packages[id])
            ) {
                throw new Error(
                    `Duplicate artifact for ${id}: ${platform} (${packageType})`
                )
            }
            variants.add(variant)
            const { filename, sha256, size } = await publishArtifact(
                resolve(directory, file),
                output,
                ext
            )
            platforms.push({
                id: stableId(appId, variant),
                app_id: appId,
                platform,
                package_type: packageType,
                download_url: base ? new URL(filename, base).href : filename,
                sha256,
                artifact_size_bytes: size,
                file_size_mb: size / 1_000_000,
                listing_metadata,
                permissions,
                linux_package_base,
            })
            if (platform === 'Android') {
                packages[id] = {
                    metadata: {
                        name: localized('name'),
                        summary: localized('short_description'),
                        description: localized('description'),
                        license: app.license_type,
                        categories: app.categories,
                        authorName: app.author_name ?? app.developer_name,
                        webSite: app.website_url,
                        sourceCode: app.source_code_url ?? app.repo_url,
                        issueTracker: app.issue_tracker_url,
                        changelog: app.changelog_url,
                    },
                    versions: {
                        [sha256]: {
                            file: { name: `/${filename}`, sha256, size },
                            manifest: {
                                versionName: version,
                                versionCode: code,
                            },
                            whatsNew: localized('changelog'),
                        },
                    },
                }
            }
        }
        const metadata = Object.fromEntries(
            appFields
                .split(',')
                .filter((key) => Object.hasOwn(app, key))
                .map((key) => [key, app[key]])
        )
        apps.push({
            ...metadata,
            name,
            short_description: text('short_description'),
            description: text('description'),
            changelog: text('changelog'),
            id: appId,
            platforms,
        })
    }
    const json = (value) => `${JSON.stringify(value, null, 4)}\n`
    await publishFile(join(output, 'index-v2.json'), json({ packages }))
    const catalog = {
        schema_version: 1,
        generated_at: new Date().toISOString(),
        apps,
    }
    await publishFile(join(output, 'catalog.json'), json(catalog))
    for (const platform of supported) {
        const platformApps = apps
            .map((app) => ({
                ...app,
                platforms: app.platforms.filter(
                    (entry) => entry.platform === platform
                ),
            }))
            .filter((app) => app.platforms.length > 0)
        await publishFile(
            join(output, `catalog-${platform.toLowerCase()}.json`),
            json({ ...catalog, apps: platformApps })
        )
    }
    return apps.length
}

async function readAppDefinitions(manifest, directory) {
    if (manifest?.apps_dir === undefined) {
        if (!Array.isArray(manifest?.apps) || !manifest.apps.length) {
            throw new Error('Set apps_dir or provide a non-empty apps array')
        }
        return manifest.apps.map((app) => ({ app, directory }))
    }
    if (
        manifest.apps !== undefined ||
        typeof manifest.apps_dir !== 'string' ||
        !manifest.apps_dir.trim()
    ) {
        throw new Error('Set apps_dir to a directory path and omit apps')
    }
    const appDirectory = resolve(directory, manifest.apps_dir)
    const entries = await readdir(appDirectory, { withFileTypes: true })
    const files = entries
        .filter((entry) => entry.isFile() && extname(entry.name) === '.json')
        .map((entry) => entry.name)
        .sort()
    if (!files.length)
        throw new Error(`No app JSON files found in ${appDirectory}`)

    const definitions = []
    for (const name of files) {
        const file = join(appDirectory, name)
        const text = await readFile(file, 'utf8')
        let app
        try {
            app = JSON.parse(text)
        } catch (error) {
            throw new Error(`Invalid JSON in ${file}: ${error.message}`)
        }
        if (!app || typeof app !== 'object' || Array.isArray(app)) {
            throw new Error(`Expected one app object in ${file}`)
        }
        definitions.push({ app, directory: appDirectory })
    }
    return definitions
}

function stableId(namespace, name) {
    const hex = createHash('sha256')
        .update(JSON.stringify([namespace, name]))
        .digest('hex')
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-8${hex.slice(13, 16)}-8${hex.slice(17, 20)}-${hex.slice(20, 32)}`
}

async function publishArtifact(source, output, ext) {
    const temp = join(output, `${randomUUID()}.tmp`)
    try {
        await copyFile(source, temp, constants.COPYFILE_EXCL)
        const hash = createHash('sha256')
        let size = 0
        for await (const chunk of createReadStream(temp)) {
            hash.update(chunk)
            size += chunk.length
        }
        if (!size) throw new Error(`Empty artifact: ${source}`)
        const sha256 = hash.digest('hex')
        const filename = `${sha256}${ext}`
        await rename(temp, join(output, filename))
        return { filename, sha256, size }
    } finally {
        await rm(temp, { force: true })
    }
}

async function publishFile(path, content) {
    const temp = `${path}.${randomUUID()}.tmp`
    try {
        await writeFile(temp, content, { flag: 'wx' })
        await rename(temp, path)
    } finally {
        await rm(temp, { force: true })
    }
}
