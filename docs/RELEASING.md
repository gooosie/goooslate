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

Outputs for version 0.1.0:

- release/goooslate-0.1.0.zip — manifest.json is at the ZIP root, ready to extract/load or submit to a store.
- release/goooslate-0.1.0.zip.sha256 — SHA-256 integrity checksum.
- release/goooslate-0.1.0-checks.json — artifact validation results and checksum. Test results are reported by the test runners and are not implied by this JSON.

The archive uses sorted file names and fixed ZIP timestamps. Packaging verifies every extracted byte against dist/. The allowlist rejects unexpected files, and validation checks versions, entry points, local HTML assets, bundled licenses and privacy policy, and common secret/personal-path patterns. Automated scanning cannot establish that arbitrary data is nonsensitive; review the source and archive before upload.

## Version and source preparation

1. Update package.json and public/manifest.json to the same three-part numeric version. Use npm install --package-lock-only --ignore-scripts to synchronize lockfile metadata. Chrome version components must fit its supported range and updates must increase the version.
2. Write the corresponding CHANGELOG.md entry. Record data-handling changes in PRIVACY.md; the build generates privacy.html from it.
3. Check the current official model catalogs and deprecations. Presets are conveniences; changing a model can also require changing request parameters. Use a throwaway test key for any live checks and revoke it afterward. Do not put keys into source files or GitHub Actions secrets merely for unit/browser tests; those use local mocks.
4. Review git status, the exact staged diff, ignore rules, source and generated archive. On a new repository, create the initial commit after this review. Before later releases, also inspect history for accidentally committed secrets; revoke any exposed keys.
5. Run the checks above in a clean checkout and manually smoke-test the target browsers and representative public sites. The automated Chromium tests do not establish Chrome Web Store approval, Edge compatibility or live-provider availability for a particular account.

## GitHub release

Connect the local repository to the intended remote, enable GitHub Actions and enable private vulnerability reporting. Make the source and policy publicly accessible when ready. No repository address or maintainer identity is invented in this project.

After reviewing and committing a release, create an annotated vVERSION tag matching package.json. Push only when the owner authorizes publication. A pushed v* tag runs .github/workflows/release.yml; a mismatched version fails validation. The workflow only uploads a build artifact to the Actions run: it does not create a GitHub Release or submit to a browser store.

Create a GitHub Release from the reviewed tag, paste the changelog entry and attach the ZIP, checksum and check report. Verify downloaded checksums and installation from the extracted ZIP before marking it public. Do not upload node_modules/, the entire working directory, source maps, local settings or test browser profiles.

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
