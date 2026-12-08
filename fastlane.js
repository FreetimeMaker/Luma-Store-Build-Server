import { readdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'

export async function readFastlane(directory, versionCode) {
    const entries = await readdir(directory, { withFileTypes: true })
    const locales = entries
        .filter(
            (entry) =>
                entry.isDirectory() &&
                /^[a-z]{2,3}(?:-[a-z0-9]{2,8})*$/i.test(entry.name)
        )
        .map((entry) => entry.name)
        .sort()
    if (!locales.length)
        throw new Error(`No Fastlane locale directories in ${directory}`)

    const fields = {
        name: 'title.txt',
        short_description: 'short_description.txt',
        description: 'full_description.txt',
        changelog: join('changelogs', `${versionCode}.txt`),
    }
    const translations = Object.fromEntries(
        Object.keys(fields).map((field) => [field, {}])
    )
    for (const locale of locales) {
        for (const [field, filename] of Object.entries(fields)) {
            try {
                const text = (
                    await readFile(join(directory, locale, filename), 'utf8')
                ).trim()
                if (text) translations[field][locale] = text
            } catch (error) {
                if (error.code !== 'ENOENT') throw error
            }
        }
    }
    return translations
}

export function defaultFastlaneText(translations) {
    return (
        translations['en-US'] ??
        translations.en ??
        Object.values(translations)[0]
    )
}
