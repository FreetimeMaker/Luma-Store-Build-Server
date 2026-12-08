import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { createSource } from './catalog.js'
import { run } from './cli.js'

const id = '34894b15-caa9-4be1-b778-2bd297d80cea'
const otherId = '27f14516-07f6-46ea-9970-c3d8687f956c'
const env = {
    SUPABASE_URL: 'https://example.test',
    SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_test',
}

test('builds a CLI catalog from paginated website data', async (t) => {
    const source = createSource(env, async (url, options) => {
        assert.equal(options.headers.apikey, env.SUPABASE_PUBLISHABLE_KEY)
        const offset = Number(url.searchParams.get('offset'))
        switch (url.pathname) {
            case '/rest/v1/store_apps':
                assert.equal(url.searchParams.get('archived_at'), 'is.null')
                assert.equal(url.searchParams.get('order'), 'id.asc')
                assert.ok(
                    !url.searchParams
                        .get('select')
                        .includes('luma_submission_id')
                )
                return Response.json(
                    [
                        [{ id, name: 'Luma', version_code: 12 }],
                        [{ id: otherId }],
                    ][offset] ?? []
                )
            case '/rest/v1/store_app_platforms':
                assert.match(url.searchParams.get('select'), /listing_metadata/)
                return Response.json(
                    offset
                        ? []
                        : [
                              {
                                  app_id: id,
                                  platform: 'Android',
                                  sha256: 'example',
                              },
                              { app_id: 'archived', platform: 'Linux' },
                          ]
                )

            default:
                throw new Error(`Unexpected request: ${url}`)
        }
    })
    const dir = await mkdtemp(join(tmpdir(), 'luma-catalog-'))
    t.after(() => rm(dir, { recursive: true, force: true }))
    const file = join(dir, 'catalog.json')
    const output = []
    const options = { source, print: (text) => output.push(text) }
    await run(['build', file], options)
    const catalog = JSON.parse(await readFile(file, 'utf8'))
    assert.deepEqual(
        catalog.apps.map(({ platforms }) => platforms.length),
        [1, 0]
    )
    assert.equal(catalog.apps[0].platforms[0].sha256, 'example')
    assert.equal(catalog.apps[0].version_code, 12)

    assert.match(output.at(-1), /Built .+ \(2 apps\)/)
    const offline = createSource(
        env,
        async () => new Response(null, { status: 503 })
    )
    await assert.rejects(run(['build', file], { source: offline }), /HTTP 503/)
    assert.deepEqual(JSON.parse(await readFile(file, 'utf8')), catalog)
})

test('rejects privileged keys and surfaces upstream failures', async () => {
    assert.throws(
        () =>
            createSource({
                ...env,
                SUPABASE_PUBLISHABLE_KEY: 'sb_secret_test',
            }),
        /privileged key/
    )
    const source = createSource(
        env,
        async () => new Response(null, { status: 503 })
    )
    await assert.rejects(source.build(), /HTTP 503/)
})
