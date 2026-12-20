# packfetch

[![npm](https://img.shields.io/npm/v/packfetch)](https://www.npmjs.com/package/packfetch)
[![PyPI](https://img.shields.io/pypi/v/packfetch)](https://pypi.org/project/packfetch/)
[![CI](https://github.com/wojd0/packfetch/actions/workflows/ci.yml/badge.svg)](https://github.com/wojd0/packfetch/actions/workflows/ci.yml)
[![license](https://img.shields.io/github/license/wojd0/packfetch)](LICENSE)

Show the system information summary of your machine with one command:

```sh
npx packfetch
uvx packfetch
pipx run packfetch
```

packfetch is a small npm package and Python package for [fastfetch](https://github.com/fastfetch-cli/fastfetch). You do not need to install fastfetch first. You only need Node.js 20 or later, or Python 3.9 or later.

## How it works

Both the npm package and the Python package are lightweight launchers with no dependencies, no install scripts, and no bundled binaries. You do not need a new packfetch release when fastfetch releases a new version.

At the first start, packfetch does these steps:

1. It resolves the latest official fastfetch release from GitHub (or uses `PACKFETCH_VERSION` if set).
2. It selects and downloads the fastfetch build for your operating system and CPU (approximately 1.5 MB).
3. It verifies the SHA-256 checksum against the release's `SHA256SUMS.txt` when available. If the checksums differ, packfetch stops.
4. It extracts the build into a local cache directory. Subsequent starts run directly from the cache with no network requests.

Then packfetch starts fastfetch with your arguments and returns the exit code of fastfetch.

## Usage

packfetch sends all arguments to fastfetch:

```sh
npx packfetch --logo none
uvx packfetch -c examples/2
pipx run packfetch --list-presets
npx packfetch --help
```

To use packfetch more frequently, install it:

```sh
npm install --global packfetch
uv tool install packfetch
pipx install packfetch
```

To update the cached fastfetch binary to the latest release:

```sh
PACKFETCH_UPDATE=1 packfetch --version
```

To run a specific fastfetch version:

```sh
PACKFETCH_VERSION=2.72.0 packfetch --version
```

For all fastfetch options, refer to the [fastfetch wiki](https://github.com/fastfetch-cli/fastfetch/wiki).

## Supported platforms

| Operating system | CPU architectures |
| --- | --- |
| Linux (glibc) | x64, arm64, arm (armv7l), ia32, ppc64le, riscv64, s390x |
| Linux (musl, for example Alpine) | x64 |
| macOS (matches upstream build OS) | x64, arm64 |
| Windows | x64, arm64 |
| Android (Termux) | arm64, x64, arm |
| FreeBSD, OpenBSD, NetBSD | x64 |
| Solaris, OmniOS | x64 |

On Linux x64 and arm64 with glibc older than 2.34, packfetch uses the `polyfilled` fastfetch build. This build also operates on old distributions.

The official fastfetch builds for macOS operate only on the macOS version of the fastfetch build machine or later. If the downloaded macOS build requires a newer macOS than yours, packfetch falls back to `fastfetch` from your `PATH` (for example via `brew install fastfetch`).

If your platform is not in the table, install fastfetch with your package manager. packfetch then uses the `fastfetch` executable from your `PATH`. You can also set `PACKFETCH_BINARY` to the fastfetch executable.

## Configuration

| Environment variable | Effect |
| --- | --- |
| `PACKFETCH_VERSION` | Pins a specific fastfetch release tag (for example `2.72.0`) instead of resolving the latest release. |
| `PACKFETCH_UPDATE` | Set to `1` (or `true`) to check for a newer fastfetch release and update the cached build. |
| `PACKFETCH_BINARY` | Sets the path of a fastfetch executable. packfetch does not download or use its own cache. |
| `PACKFETCH_CACHE_DIR` | Sets the cache directory for downloads. |
| `PACKFETCH_DOWNLOAD_BASE` | Sets a mirror URL for downloads. The mirror must contain the fastfetch release archive (and optionally `SHA256SUMS.txt`). |
| `PACKFETCH_TARGET` | Forces a fastfetch build target, for example `linux-amd64-polyfilled`. |

The default cache directory is:

- Linux and other Unix systems: `$XDG_CACHE_HOME/packfetch`, or `~/.cache/packfetch`
- macOS: `~/Library/Caches/packfetch`
- Windows: `%LOCALAPPDATA%\packfetch\Cache`

To remove the downloaded builds, delete the cache directory.

## Development

The repository contains these parts:

- `bin/` and `lib/`: the npm package.
- `python/packfetch/`: the Python package.
- `scripts/build_wheels.py`: the script that builds the universal Python wheel into `dist/`.

To test and run packfetch from the repository, use these commands:

```sh
npm test
npm run test:python
node bin/packfetch.js
PYTHONPATH=python python3 -m packfetch
npm run build:wheels
```

## Release

The [release workflow](.github/workflows/release.yml) publishes packfetch to npm and to PyPI when you publish a GitHub release. The workflow uses trusted publishing, so you do not need a token in GitHub.

Do these steps one time:

1. On PyPI, open **Your account**, then **Publishing**. Add a pending trusted publisher with the project name `packfetch`, the owner `wojd0`, the repository `packfetch`, the workflow `release.yml`, and the environment `pypi`.
2. Publish the first npm version from your computer: run `npm login`, then `npm publish`.
3. On npmjs.com, open the package settings of `packfetch`. Add a trusted publisher with the repository `wojd0/packfetch` and the workflow `release.yml`. In **Allowed actions**, permit `npm publish`.

Then, whenever packfetch itself changes:

1. Increase the version in `package.json`, and push the commit.
2. Create a GitHub release with the tag `v<version>`, for example `v1.0.1`.

## License

packfetch has the [MIT license](LICENSE). fastfetch is downloaded directly from its official releases and is not bundled with packfetch.

packfetch is not an official fastfetch project.
