# Luma Store CLI

Builds a JSON catalog of published apps from the same Supabase project as the [Luma Store Website](https://github.com/FreetimeMaker/Luma-Store-Website). The CLI does not run a server or build app binaries.

## Self-host an Android, Windows or Linux catalog

Third-party developers do not need a Luma Store account or Supabase key. To keep one JSON file per app, create a repository-level `manifest.json`:

```json
{
    "apps_dir": "apps",
    "base_url": "https://example.org/luma/repo/"
}
```

Put one app object in each `apps/*.json` file. For example, save `apps/org.example.myapp.json`:

```json
{
    "package_name": "org.example.myapp",
    "name": "My App",
    "version": "1.0.0",
    "version_code": 1,
    "apk": "../releases/myapp.apk"
}
```

Run `node cli.js build-repo manifest.json` to combine all app files into `dist/repo/catalog.json` and the Android-only `dist/repo/index-v2.json`. Each artifact path is relative to its app JSON file; `apps_dir` is relative to the manifest. For Windows and Linux, use the `platforms` format below. `base_url` is optional for Android-only sources.

For backwards compatibility, the manifest may instead contain an inline `apps` array. Do not combine `apps` and `apps_dir`. Example inline manifest:

```json
{
    "apps": [
        {
            "package_name": "org.example.myapp",
            "name": "My App",
            "short_description": "A short summary",
            "version": "1.0.0",
            "version_code": 1,
            "apk": "releases/myapp.apk"
        }
    ]
}
```

Run `node cli.js build-repo manifest.json` (or `luma-store build-repo manifest.json` after installation). It writes `index-v2.json` and SHA-256-named APKs to `dist/repo`. APK paths are relative to the manifest. Use the actual package name and version from each APK; the CLI does not inspect or sign APKs. Optional fields include `description`, `categories`, `license_type`, `author_name`, `website_url`, `source_code_url`, `issue_tracker_url`, `changelog_url`, and `changelog`.

Host the entire output directory over HTTPS. Upload the APKs first, then replace `index-v2.json`. In Luma Store **Android**, add the public `index-v2.json` URL under **Sources**. The client resolves APK paths relative to that URL. This is a custom source, not a submission to the official catalog or a signed F-Droid repository. Desktop import has not been verified.

### Platform catalogs

`build-repo` also writes `catalog-android.json`, `catalog-windows.json`, and `catalog-linux.json` beside `catalog.json`. Each uses the same schema and app IDs as the combined catalog but contains only apps and artifacts for its platform. A platform with no apps gets an empty `apps` array. `index-v2.json` remains the custom-source index for Luma Store Android.

### Android metadata from Fastlane

Set `fastlane_dir` in an Android app JSON to import text from a local Fastlane checkout. For example, if the app JSON lives under `apps/`, use `"fastlane_dir": "../fastlane/metadata/android"`. The path is relative to the app JSON (or to the manifest for inline apps).

The CLI reads each locale's `title.txt`, `short_description.txt`, `full_description.txt`, and `changelogs/<version_code>.txt`. The Android index preserves translations. `catalog.json` uses `en-US`, then `en`, then the first available locale in filename order for each field. Explicit text in the app JSON overrides that field; `name` can be omitted if Fastlane supplies a title. The APK path and version still come from the app JSON. Images are not imported.

### Windows and Linux artifacts

Use `platforms` instead of the `apk` shortcut to include desktop builds, with or without Android. A repository containing desktop artifacts needs `base_url`, the public HTTPS URL of the output directory:

```json
{
    "base_url": "https://example.org/luma/repo/",
    "apps": [
        {
            "package_name": "org.example.myapp",
            "name": "My App",
            "version": "1.0.0",
            "version_code": 1,
            "platforms": [
                { "platform": "Android", "file": "releases/myapp.apk" },
                { "platform": "Windows", "file": "releases/myapp.msi" },
                { "platform": "Linux", "file": "releases/myapp.AppImage" }
            ]
        }
    ]
}
```

The same `build-repo` command writes `catalog.json` using the official export's app and platform field names. It includes download URLs, file sizes and SHA-256 checksums for all artifacts. Set `package_type` explicitly if the last filename extension does not describe the package (for example, `tar.gz`). `index-v2.json` contains only Android entries. Serve the catalogs, Android index and their artifacts together. The Windows and Linux exports are available to consumers of `catalog.json`; a custom-source import in the Luma Store Desktop app is not verified.

## Official catalog setup

Requires Node.js 22 or newer. No runtime dependencies are needed.

1. Copy `.env.example` to `.env` in your working directory.
2. Set `SUPABASE_URL` and `SUPABASE_PUBLISHABLE_KEY` to the website project's URL and publishable (or legacy anon) key. The website's `NEXT_PUBLIC_SUPABASE_*` equivalents are also accepted. Do not use a service-role key.

## Commands

```sh
node cli.js --help
node cli.js build
node cli.js build out/catalog.json

```

`npm run build` is a shortcut for `node cli.js build`. If the package is installed, the executable is named `luma-store`.

`build` defaults to `dist/catalog.json`. Set `CATALOG_FILE` or pass a path to change it. The artifact contains `schema_version`, `generated_at`, and `apps`. Each app includes public listing metadata and its `platforms`, including download URLs and checksums. Archived apps and internal submission IDs are excluded. A failed build leaves the previous snapshot intact.

Run `npm test` to check the commands with mocked Supabase responses.
