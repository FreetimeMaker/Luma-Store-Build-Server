import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { run } from './cli.js'

test('builds an Android custom source without credentials', async (t) => {
    const dir = await mkdtemp(join(tmpdir(), 'luma-repo-'))
    t.after(() => rm(dir, { recursive: true, force: true }))
    const app = {
        package_name: 'org.example.app',
        name: 'Example',
        version: '1.2',
        version_code: 12,
        apk: 'release.apk',
    }
    const manifest = join(dir, 'manifest.json')
    const output = join(dir, 'repo')
    const apk = Buffer.from('test artifact')
    await writeFile(join(dir, app.apk), apk)
    await writeFile(manifest, JSON.stringify({ apps: [app] }))
    const build = () =>
        run(['build-repo', manifest, output], { env: {}, print() {} })
    await build()
    const indexFile = join(output, 'index-v2.json')
    const index = await readFile(indexFile, 'utf8')
    const appIndex = JSON.parse(index).packages[app.package_name]
    const sha256 = createHash('sha256').update(apk).digest('hex')
    assert.equal(appIndex.metadata.name['en-US'], 'Example')
    assert.deepEqual(appIndex.versions[sha256].manifest, {
        versionName: '1.2',
        versionCode: 12,
    })
    assert.deepEqual(appIndex.versions[sha256].file, {
        name: `/${sha256}.apk`,
        sha256,
        size: apk.length,
    })
    assert.deepEqual(await readFile(join(output, `${sha256}.apk`)), apk)
    await writeFile(manifest, JSON.stringify({ apps: [app, app] }))
    await assert.rejects(build(), /Duplicate package/)
    assert.equal(await readFile(indexFile, 'utf8'), index)
})

test('exports Windows and Linux artifacts without adding them to the Android index', async (t) => {
    const dir = await mkdtemp(join(tmpdir(), 'luma-desktop-'))
    t.after(() => rm(dir, { recursive: true, force: true }))
    const manifest = join(dir, 'manifest.json')
    const output = join(dir, 'repo')
    const platforms = [
        { platform: 'Windows', file: 'app.msi' },
        { platform: 'Linux', file: 'app.AppImage' },
    ]
    for (const { file } of platforms) await writeFile(join(dir, file), file)
    const apps = [
        {
            package_name: 'org.example.desktop',
            name: 'Desktop',
            version: '1.0',
            version_code: 1,
            platforms,
        },
    ]
    const build = () =>
        run(['build-repo', manifest, output], { env: {}, print() {} })
    await writeFile(manifest, JSON.stringify({ apps }))
    await assert.rejects(build(), /base_url/)
    const base_url = 'https://example.org/luma/repo'
    await writeFile(manifest, JSON.stringify({ base_url, apps }))
    await build()
    const {
        apps: [entry],
    } = JSON.parse(await readFile(join(output, 'catalog.json'), 'utf8'))
    assert.deepEqual(
        entry.platforms.map(({ platform }) => platform),
        ['Windows', 'Linux']
    )
    for (const platform of ['Windows', 'Linux']) {
        const file = `catalog-${platform.toLowerCase()}.json`
        const catalog = JSON.parse(await readFile(join(output, file), 'utf8'))
        assert.deepEqual(catalog.apps, [
            {
                ...entry,
                platforms: entry.platforms.filter(
                    (artifact) => artifact.platform === platform
                ),
            },
        ])
    }
    const android = JSON.parse(
        await readFile(join(output, 'catalog-android.json'), 'utf8')
    )
    assert.deepEqual(android.apps, [])
    for (const [
        index,
        { download_url, sha256, app_id },
    ] of entry.platforms.entries()) {
        assert.equal(app_id, entry.id)
        const filename = new URL(download_url).pathname.split('/').at(-1)
        assert.equal(download_url, `${base_url}/${filename}`)
        const artifact = await readFile(join(output, filename))
        assert.equal(artifact.toString(), platforms[index].file)
        assert.equal(
            sha256,
            createHash('sha256').update(artifact).digest('hex')
        )
    }
    assert.deepEqual(
        JSON.parse(await readFile(join(output, 'index-v2.json'), 'utf8')),
        { packages: {} }
    )
})

test('combines one JSON file per app into both repository indexes', async (t) => {
    const dir = await mkdtemp(join(tmpdir(), 'luma-apps-'))
    t.after(() => rm(dir, { recursive: true, force: true }))
    const manifest = join(dir, 'manifest.json')
    const output = join(dir, 'repo')
    await mkdir(join(dir, 'apps'))
    await writeFile(manifest, JSON.stringify({ apps_dir: 'apps' }))
    for (const name of ['second', 'first']) {
        await writeFile(join(dir, `${name}.apk`), name)
        await writeFile(
            join(dir, 'apps', `${name}.json`),
            JSON.stringify({
                package_name: `org.example.${name}`,
                name,
                version: '1.0',
                version_code: 1,
                apk: `../${name}.apk`,
            })
        )
    }
    const build = () =>
        run(['build-repo', manifest, output], { env: {}, print() {} })
    await build()
    const catalogPath = join(output, 'catalog.json')
    const catalog = await readFile(catalogPath, 'utf8')
    assert.deepEqual(
        JSON.parse(catalog).apps.map((app) => app.name),
        ['first', 'second']
    )
    const { packages } = JSON.parse(
        await readFile(join(output, 'index-v2.json'), 'utf8')
    )
    assert.deepEqual(Object.keys(packages), [
        'org.example.first',
        'org.example.second',
    ])
    await writeFile(join(dir, 'apps', 'bad.json'), 'not JSON')
    await assert.rejects(build(), /Invalid JSON in .*bad\.json/)
    assert.equal(await readFile(catalogPath, 'utf8'), catalog)
})

test('imports localized Android Fastlane text with app JSON overrides', async (t) => {
    const dir = await mkdtemp(join(tmpdir(), 'luma-fastlane-'))
    t.after(() => rm(dir, { recursive: true, force: true }))
    const manifest = join(dir, 'manifest.json')
    const output = join(dir, 'repo')
    const fastlane = join(dir, 'fastlane', 'metadata', 'android')
    for (const [locale, title] of [
        ['de-DE', 'Deutscher Titel'],
        ['en-US', 'English title'],
    ]) {
        const directory = join(fastlane, locale)
        await mkdir(join(directory, 'changelogs'), { recursive: true })
        await writeFile(join(directory, 'title.txt'), `${title}\n`)
        await writeFile(join(directory, 'short_description.txt'), 'Overridden')
        await writeFile(
            join(directory, 'changelogs', '10.txt'),
            `Release ${locale}`
        )
    }
    await writeFile(
        join(fastlane, 'de-DE', 'full_description.txt'),
        'Beschreibung'
    )
    await mkdir(join(dir, 'apps'))
    await writeFile(join(dir, 'release.apk'), 'apk fixture')
    await writeFile(manifest, JSON.stringify({ apps_dir: 'apps' }))
    await writeFile(
        join(dir, 'apps', 'example.json'),
        JSON.stringify({
            package_name: 'org.example.app',
            version: '1.0',
            version_code: 10,
            apk: '../release.apk',
            fastlane_dir: '../fastlane/metadata/android',
            short_description: 'Manual summary',
        })
    )
    await run(['build-repo', manifest, output], { env: {}, print() {} })
    const {
        apps: [app],
    } = JSON.parse(await readFile(join(output, 'catalog.json'), 'utf8'))
    assert.equal(app.name, 'English title')
    assert.equal(app.short_description, 'Manual summary')
    assert.equal(app.description, 'Beschreibung')
    assert.equal(app.changelog, 'Release en-US')
    const { packages } = JSON.parse(
        await readFile(join(output, 'index-v2.json'), 'utf8')
    )
    const { metadata, versions } = packages[app.package_name]
    assert.deepEqual(metadata.name, {
        'de-DE': 'Deutscher Titel',
        'en-US': 'English title',
    })
    assert.deepEqual(metadata.summary, { 'en-US': 'Manual summary' })
    assert.deepEqual(Object.values(versions)[0].whatsNew, {
        'de-DE': 'Release de-DE',
        'en-US': 'Release en-US',
    })
})
