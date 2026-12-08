# Contributing

GoooSlate is a Chromium Manifest V3 extension. Contributions are welcome under the MIT license in LICENSE. By submitting a contribution, you agree that your contribution is provided under that license.

## Development

Use Node.js 24 LTS (see .node-version / .nvmrc).

```sh
npm ci
npm run check
npm run build
npx playwright install chromium
npm run test:browser
```

Load dist/ as an unpacked extension for manual testing. Use a separate browser profile and a local mock API; never commit real credentials or use private page content in fixtures. npm run watch rebuilds the extension; reload it from chrome://extensions after changes.

## Changes and bug reports

Open a repository issue with the browser version, extension version, relevant site, expected behavior and minimal reproduction. Redact keys and private text. Security reports follow SECURITY.md.

Keep pull requests focused. Explain the user-visible behavior, why it changed and how it was verified. Add a regression test when fixing a behavioral defect. Changes to extraction, display modes or Shadow DOM should include a real-browser test; happy-dom does not reproduce browser styling boundaries reliably. Include privacy-policy updates when data handling changes.

Do not commit dist/, release archives, browser profiles, .env files, .npmrc credentials or generated test results. Do not add remote executable code, eval-based execution or telemetry without an explicit project decision. Dependencies used only to build or test belong in devDependencies.

Before release, follow docs/RELEASING.md. The project is a browser extension, so package.json remains private to prevent accidental npm publication.
