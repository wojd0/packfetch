# packfetch

[![npm](https://img.shields.io/npm/v/packfetch)](https://www.npmjs.com/package/packfetch)
[![PyPI](https://img.shields.io/pypi/v/packfetch)](https://pypi.org/project/packfetch/)
[![CI](https://github.com/wojd0/packfetch/actions/workflows/ci.yml/badge.svg)](https://github.com/wojd0/packfetch/actions/workflows/ci.yml)
[![license](https://img.shields.io/github/license/wojd0/packfetch)](LICENSE)

Run [fastfetch](https://github.com/fastfetch-cli/fastfetch) with one command, no separate installation required. Requires Node.js 20+ or Python 3.9+.

npm

```sh
npx packfetch
```

uv

```sh
uvx packfetch
```

pipx

```sh
pipx run packfetch
```

## How it works

packfetch is a dependency-free launcher with no install scripts or bundled binaries. Each packfetch version pins one fastfetch release and the SHA-256 hash of each of its archives in [fastfetch.json](fastfetch.json). On first run, it downloads the matching official archive from GitHub, verifies it against the pinned hash, and caches it locally. Subsequent runs execute directly from the cache with no network requests, forwarding all arguments and exit codes to fastfetch.

## Usage

All arguments are passed directly to fastfetch (see the [fastfetch wiki](https://github.com/fastfetch-cli/fastfetch/wiki)):

```sh
npx packfetch --logo none
npx packfetch -c examples/2
```

Use the latest fastfetch release before packfetch pins it, or use a specific release:

```sh
PACKFETCH_UPDATE=1 npx packfetch --version
PACKFETCH_VERSION=2.72.0 npx packfetch --version
```

These releases have no pinned hash. packfetch verifies them against the `SHA256SUMS.txt` file of the release, and stops if there is no checksum. fastfetch releases before 2.72.0 do not have this file.

### Configuration

| Environment variable | Default | Description |
| --- | --- | --- |
| `PACKFETCH_VERSION` | Pinned release | Use a specific fastfetch release tag (e.g. `2.72.0`). |
| `PACKFETCH_UPDATE` | `false` | Check for and download a release newer than the pinned one immediately (`1` or `true`). |
| `PACKFETCH_AUTO_UPDATE` | `false` | Check for a release newer than the pinned one on the first run each day (`1` or `true`). |
| `PACKFETCH_BINARY` | None | Path to a local fastfetch executable; skips downloading and caching. |
| `PACKFETCH_CACHE_DIR` | See [Cache](#cache) | Directory used to store downloaded fastfetch binaries. |
| `PACKFETCH_DOWNLOAD_BASE` | Official GitHub releases | Mirror base URL for the release archives. The pinned release must match the pinned hashes. With `PACKFETCH_VERSION`, the mirror must also serve `SHA256SUMS.txt`. |
| `PACKFETCH_TARGET` | Auto-detected | Specific fastfetch build target to download (e.g. `linux-amd64-polyfilled`). |

### Cache

Downloaded builds are stored in:

- **Linux / Unix:** `$XDG_CACHE_HOME/packfetch` or `~/.cache/packfetch`
- **macOS:** `~/Library/Caches/packfetch`
- **Windows:** `%LOCALAPPDATA%\packfetch\Cache`

Delete the cache directory to remove downloaded builds.

### Fallback

If no prebuilt binary is available or compatible, packfetch falls back to a locally installed `fastfetch` on your `PATH` (or `PACKFETCH_BINARY`).

## Supported platforms

All platforms supported by official [fastfetch](https://github.com/fastfetch-cli/fastfetch) releases are supported.

### Notes

- **Older Linux (glibc < 2.34):** On x64 and arm64, packfetch automatically selects the `polyfilled` build.
- **Older macOS:** Upstream macOS builds require the OS version of fastfetch's build runner or newer.

## Versioning

packfetch is versioned independently of fastfetch. A [daily workflow](.github/workflows/update-fastfetch.yml) pins new fastfetch releases and publishes a new packfetch version:

| New fastfetch release | New packfetch version |
| --- | --- |
| Patch or minor | Patch |
| Major | Minor |

The workflow pins a release only if all of these are true:

- The release and each of its files did not change for at least 2 days.
- The release is not a pre-release and has a `SHA256SUMS.txt` file that matches its files.
- The release has no known vulnerability that the pinned release does not have. The workflow reads the [fastfetch security advisories](https://github.com/fastfetch-cli/fastfetch/security/advisories), [NVD](https://nvd.nist.gov/) and [OSV](https://osv.dev/).
- All CI tests pass with the new release.

Whenever a GitHub release is published, the [release workflow](.github/workflows/release.yml) publishes both the npm package and the Python package under the same version.

## License

[MIT](LICENSE). fastfetch is downloaded from its official releases and is not bundled. packfetch is not affiliated with the fastfetch project.
