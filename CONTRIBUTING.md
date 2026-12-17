# Contributing

## Development Setup

```bash
git clone https://github.com/j-256/git-crypt-vscode.git && cd git-crypt-vscode
npm install
npm run reinstall
```

Reload VSCode to pick up changes.

## Commands

```bash
npm run build       # Build once (esbuild -> dist/extension.js)
npm run watch       # Build on change
npm test            # Run unit tests (node:test + tsx)
npm run package     # Create .vsix
npm run reinstall   # Clean, package, and install the extension locally
```

## Testing

Tests create a temporary git-crypt repo via `test/fixture.ts`. Requires `git-crypt` installed and in PATH.

```bash
npm test
```

## Architecture

```
src/
  detector.ts   # Cached set of git-crypt files per repository
  extension.ts  # Activation, PATH augmentation, wiring, file decoration provider
  git.ts        # Low-level git/git-crypt command helpers (execFile, no shell)
  repository-refresh.ts # Debounced refreshes after Git repository state changes
```

The extension uses `*` activation so it can augment `process.env.PATH` before the git extension's async repo discovery triggers clean/smudge filters. `extensionDependencies` on `vscode.git` ensures our activation runs right after the git extension's, and our PATH augmentation is synchronous so it completes before any async git operations execute. The `package` and `publish` npm scripts pass `--allow-star-activation` to vsce to acknowledge this is intentional (our activation is lightweight). After PATH setup, the extension checks for `git-crypt` availability, scans workspace repositories for git-crypt files via `git check-attr`, and registers a file decoration provider. Repository state changes trigger debounced, serialized rescans so tracked paths and `.gitattributes` changes update decorations without reloading the window. All git interaction uses `execFile` with array arguments (no shell) to prevent command injection.

## Release Workflow

Releases are fully automated via `npm version`:

```bash
npm version patch   # or minor, major
```

This single command:

1. **preversion** — verifies you're on `main`, runs build + tests
2. Bumps version in package.json
3. Commits the version bump and creates a `v*` tag
4. **postversion** — pushes the commit and tag to origin

CI then takes over:

5. Runs tests
6. Validates the tag is on `main` and matches package.json version
7. Builds static git-crypt binaries for macOS (arm64) and Linux (x64, arm64)
8. Packages platform-specific VSIX files (with bundled binary) and a universal VSIX (without)
9. Publishes all VSIX files to the VS Code Marketplace
10. Creates a GitHub release with all VSIX files attached

### Dry Runs

From a feature branch already pushed to this repository, run the workflow against its remote tip.

```bash
gh workflow run ci.yml --ref "$(git branch --show-current)" -f dry_run=true
```

Manual runs default to `dry_run=true`. They build the binaries, package the VSIX files, verify their contents, and upload the generated cover as an artifact. They skip Marketplace publication, GitHub releases, and cover commits, even when run on `main`.

### Recovery

**CI fails before or during publish**: fix the issue and retag:

```bash
npm run retag
```

This force-moves the tag to the current commit and pushes it, re-triggering CI. Marketplace publish runs before GitHub release creation, so a publish failure leaves no orphaned release to clean up.

## CI

The [CI workflow](.github/workflows/ci.yml) runs on pushes to `main`, pull requests targeting `main`, pushes of `v*` tags, and manual dispatches.

- **test** always validates the committed cover. Pushes to `main` and pull requests compare the source, build configuration, fixture, capture tools, extension manifest, and relevant dependencies with the event base. Changes to these inputs trigger a capture and artifact upload. Documentation, packaging-only updates, and tag pushes skip rendering. Manual runs always render, including dry runs.
- **build-git-crypt** builds static binaries for macOS and Linux on version tags and manual runs.
- **publish** packages and verifies the VSIX files on version tags and manual runs. Outside dry runs, Marketplace publication requires a version tag or a manual run on `main`. GitHub releases require a version tag.
- **publish-cover** commits a validated cover with changed pixels only on pushes to `main` and manual runs on `main` with `dry_run=false`. It skips the commit if `main` has advanced.
