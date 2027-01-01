# Release guide

GoooSlate ships as a Manifest V3 extension ZIP, not an npm package. package.json intentionally remains private. Preparing an archive does not publish anything.

## Reproducible local checks

Use Node.js 24 LTS and the committed package-lock.json.

```sh
npm ci
npx playwright install chromium
npm run package
npm run test:browser
npm audit --audit-level=high
```

npm run package runs type checking, unit tests, the production build, release validation and ZIP packaging. Browser tests run separately because they require the Chromium download. Both CI workflows run them before uploading an archive.

Packaging produces three files under `release/`. `VERSION` comes from `package.json`.

- `goooslate-VERSION.zip` — extension with `manifest.json` at the archive root.
- `goooslate-VERSION.zip.sha256` — SHA-256 checksum.
- `goooslate-VERSION-checks.json` — artifact validation results and checksum. Test runners report their results separately.

To verify the archive and run the browser tests against its contents in PowerShell, use the following after packaging.

```powershell
$version = (Get-Content -Raw package.json | ConvertFrom-Json).version
$zip = "release/goooslate-$version.zip"
$expected = ((Get-Content -Raw "$zip.sha256") -split '\s+')[0]
if ((Get-FileHash -Algorithm SHA256 -LiteralPath $zip).Hash -ne $expected) { throw 'Checksum mismatch' }
$folder = Join-Path ([System.IO.Path]::GetTempPath()) ([guid]::NewGuid().ToString())
Expand-Archive -LiteralPath $zip -DestinationPath $folder
$previous = $env:EXTENSION_UNPACKED_PATH
try {
  $env:EXTENSION_UNPACKED_PATH = $folder
  npm run test:browser
  if ($LASTEXITCODE -ne 0) { throw 'Browser tests failed' }
} finally {
  $env:EXTENSION_UNPACKED_PATH = $previous
}
```

The archive uses sorted file names and fixed ZIP timestamps. Packaging verifies every extracted byte against dist/. The allowlist rejects unexpected files, and validation checks versions, entry points, local HTML assets, bundled licenses and privacy policy, and common secret/personal-path patterns. Automated scanning cannot establish that arbitrary data is nonsensitive; review the source and archive before upload.

## Version and source preparation

1. Update package.json and public/manifest.json to the same three-part numeric version. Use npm install --package-lock-only --ignore-scripts to synchronize lockfile metadata. Chrome version components must fit its supported range and updates must increase the version.
2. Summarize changes since the last public release in Chinese and English in [CHANGELOG.md](../CHANGELOG.md). Record data-handling changes in [PRIVACY.md](../PRIVACY.md). The build generates `privacy.html` from it.
3. Check the current default model and request parameters against the provider's official documentation. Unit and browser checks use local mocks and require no API keys.
4. Review git status, the exact staged diff, ignore rules, source and generated archive. On a new repository, create the initial commit after this review. Before later releases, also inspect history for accidentally committed secrets; revoke any exposed keys.
5. Run the checks above in a clean checkout with `RELEASE_TAG=vVERSION`. To test the packaged ZIP directly, extract it and run `npm run test:browser` with `EXTENSION_UNPACKED_PATH` pointing to the extracted folder.
6. Manually smoke-test the target browsers and representative public sites. Automated Chromium tests cannot establish Chrome Web Store approval, Edge compatibility or live-provider availability for a particular account.

## GitHub release

Connect the local repository to the intended remote, enable GitHub Actions and enable private vulnerability reporting. Make the source and policy publicly accessible when ready. No repository address or maintainer identity is invented in this project.

After reviewing and committing a release, create an annotated vVERSION tag matching package.json. Push only when the owner authorizes publication. A pushed v* tag runs .github/workflows/release.yml; a mismatched version fails validation. The workflow only uploads a build artifact to the Actions run: it does not create a GitHub Release or submit to a browser store.

Create a GitHub Release from the reviewed tag. Copy the version's changelog entry into the release editor and link to the installation instructions and privacy policy at that tag. Attach only the matching ZIP, checksum and check report. Verify the downloaded checksum and installation from the extracted ZIP before making the release public.

## Chrome Web Store / Edge Add-ons

Use docs/STORE_LISTING.md for listing text, permission explanations and disclosure guidance. Before submission, supply the real publisher identity, support contact, public privacy-policy URL and store assets in the developer dashboard. A bundled privacy.html file alone is not a public policy URL. You may host the generated page on a site you control, or use a publicly accessible policy page from the source repository. Review the current store requirements at submission time.

Submit the extension ZIP, not an outer archive containing the release directory. Complete the data-use disclosures consistently with PRIVACY.md. Publish only after the publisher has reviewed all declarations and previews. Store review and dashboard/account configuration cannot be completed by a local build.

## First-publication checklist

- MIT copyright notice is appropriate for all contributed code and assets; third-party notices are included.
- README links, privacy-policy URL, support contact and screenshots work publicly.
- CI passes on Ubuntu and Windows; release tag matches source and archive versions.
- Chromium browser tests and representative manual browser/provider checks pass.
- ZIP contents, checksum and installation from the ZIP have been checked.
- Source, tag and the selected ZIP correspond to the same reviewed version.

Official references:

- https://developer.chrome.com/docs/webstore/publish
- https://developer.chrome.com/docs/webstore/program-policies/user-data-faq
- https://api-docs.deepseek.com/quick_start/pricing/
- https://platform.claude.com/docs/en/about-claude/model-deprecations
- https://developers.openai.com/api/docs/deprecations
