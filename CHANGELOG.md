# Changelog

All notable changes to AI-Worker will be documented in this file.

This project follows semantic versioning where practical. Until `1.0.0`, minor versions may include breaking changes when the project is still stabilizing.

## [Unreleased]

### Fixed

- Default public web research to off and require an explicit saved opt-in.
- Replace opaque host IDs and the empty task-activity message with work counts, grouped task states, and setup guidance.
- Make terminal installers choose stable Tauri releases only; prereleases require an exact tag.
- Update the MCP SDK, schema validator, Electron toolchain, and vulnerable transitive dependencies.
- Check out the tagged source before assembling Tauri release artifacts.
- Create stable release drafts for plain version tags and prerelease drafts only for suffixed tags.
- Include model-install commands in every Tauri capability profile.
- Reconcile user, security, installation, and architecture guides with the current Tauri app.

### Added

- Open-source setup and usage documentation.
- Product screenshots for the README and docs.
- Root project health files for license, contribution, conduct, security, and changelog.
- Issue templates for bug reports and feature requests.

### Changed

- README now focuses on product value, quick start, screenshots, contribution paths, and release notes.
- Package metadata now includes repository, issue tracker, and discoverability keywords.

## [0.1.2]

### Notes

- Current package version before the open-source visibility pass.
