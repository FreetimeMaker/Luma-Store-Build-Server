// Public fields selected by the website's catalog and app detail pages.
export const appFields =
    `id,name,short_description,description,developer_name,developer_id,
    category_id,icon_url,version,package_name,repo_url,license_type,subcategory,
    categories,created_at,updated_at,latest_detected_version,latest_detected_at,
    version_code,screenshots,changelog,ant_features,author_name,author_email,
    author_website,website_url,source_code_url,issue_tracker_url,translation_url,
    changelog_url,donate_url,liberapay,opencollective,bitcoin,litecoin`.replace(
        /\s/g,
        ''
    )
const platformFields = `id,app_id,platform,package_type,linux_package_base,
    download_url,file_size_mb,sha256,artifact_verified_at,artifact_size_bytes,
    permissions,repo_url,listing_metadata`.replace(/\s/g, '')

export function createSource(env = process.env, fetcher = fetch) {
    const base = env.SUPABASE_URL || env.NEXT_PUBLIC_SUPABASE_URL
    const key =
        env.SUPABASE_PUBLISHABLE_KEY || env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY
    if (!base || !key)
        throw new Error('Set SUPABASE_URL and SUPABASE_PUBLISHABLE_KEY')
    if (
        key.startsWith('sb_secret_') ||
        (key.split('.').length === 3 &&
            JSON.parse(Buffer.from(key.split('.')[1], 'base64url')).role !==
                'anon')
    ) {
        throw new Error(
            'Use a publishable or legacy anon key, not a privileged key'
        )
    }
    const root = new URL('/rest/v1/', base)

    async function request(path, query) {
        const url = new URL(path, root)
        url.search = new URLSearchParams(query).toString()
        const response = await fetcher(url, {
            headers: { apikey: key },
            signal: AbortSignal.timeout(15000),
            redirect: 'error',
        })
        if (!response.ok)
            throw new Error(`Supabase ${path}: HTTP ${response.status}`)
        return response.json()
    }

    async function list(path, query) {
        const rows = []
        const size = 100
        for (let offset = 0; ;) {
            const page = await request(path, { ...query, offset, limit: size })
            if (!Array.isArray(page))
                throw new Error(`Expected an array from ${path}`)
            if (page.length === 0) return rows
            rows.push(...page)
            offset += page.length
        }
    }

    return {
        async build() {
            const [apps, platforms] = await Promise.all([
                list('store_apps', {
                    select: appFields,
                    archived_at: 'is.null',
                    order: 'id.asc',
                }),
                list('store_app_platforms', {
                    select: platformFields,
                    order: 'id.asc',
                }),
            ])
            const entries = new Map(
                apps.map((app) => [app.id, { ...app, platforms: [] }])
            )
            for (const platform of platforms)
                entries.get(platform.app_id)?.platforms.push(platform)
            return {
                schema_version: 1,
                generated_at: new Date().toISOString(),
                apps: [...entries.values()],
            }
        },
    }
}
