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

Each packfetch version pins one fastfetch version in [`fastfetch.json`](fastfetch.json). This file also contains the SHA-256 checksum of each fastfetch build. packfetch uses only the official builds from the fastfetch GitHub release.

The Python package is a set of wheels. Each wheel contains the fastfetch build for one platform. pip, pipx, and uv select the correct wheel for your system, so packfetch does not download at runtime.

The npm package does not contain fastfetch. At the first start, it does these steps:

1. It finds the fastfetch build for your operating system and CPU.
2. It downloads that build from the fastfetch GitHub release. The download is approximately 1.5 MB.
3. It compares the SHA-256 checksum of the download with the checksum in `fastfetch.json`. If the checksums are different, packfetch stops.
4. It extracts the build into a cache directory. The next starts do not download it again.

Then packfetch starts fastfetch with your arguments, and gives back the exit code of fastfetch. Both packages have no dependencies and no install scripts.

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

For all fastfetch options, refer to the [fastfetch wiki](https://github.com/fastfetch-cli/fastfetch/wiki).

## Supported platforms

| Operating system | CPU architectures |
| --- | --- |
| Linux (glibc) | x64, arm64, arm (armv7l), ia32, ppc64le, riscv64, s390x |
| Linux (musl, for example Alpine) | x64 |
| macOS 26 or later | x64, arm64 |
| Windows | x64, arm64 |
| Android (Termux) | arm64, x64, arm |
| FreeBSD, OpenBSD, NetBSD | x64 |
| Solaris, OmniOS | x64 |

On Linux x64 and arm64 with glibc older than 2.34, packfetch uses the `polyfilled` fastfetch build. This build also operates on old distributions.

The official fastfetch builds for macOS operate only on the macOS version of the fastfetch build machine or later. For fastfetch 2.70 and later, this version is macOS 26. On an earlier macOS version, install fastfetch with Homebrew: `brew install fastfetch`. packfetch then uses that fastfetch.

If your platform is not in the table, install fastfetch with your package manager. packfetch then uses the `fastfetch` executable from your `PATH`. You can also set `PACKFETCH_BINARY` to the fastfetch executable.

On a platform without a Python wheel, pip installs the platform-independent wheel. This wheel downloads fastfetch at the first start, the same as the npm package.

## Configuration

| Environment variable | Effect |
| --- | --- |
| `PACKFETCH_BINARY` | Sets the path of a fastfetch executable. packfetch does not use its own fastfetch build. |
| `PACKFETCH_CACHE_DIR` | Sets the cache directory for downloads. |
| `PACKFETCH_DOWNLOAD_BASE` | Sets a mirror URL for downloads. The mirror must contain the same files as the fastfetch GitHub release. packfetch still checks the checksums. |
| `PACKFETCH_TARGET` | Sets the fastfetch build, for example `linux-amd64-polyfilled`. The keys of the `assets` object in [`fastfetch.json`](fastfetch.json) are the possible values. |

The default cache directory is:

- Linux and other Unix systems: `$XDG_CACHE_HOME/packfetch`, or `~/.cache/packfetch`
- macOS: `~/Library/Caches/packfetch`
- Windows: `%LOCALAPPDATA%\packfetch\Cache`

To remove the downloaded builds, delete the cache directory.

## Development

The repository contains these parts:

- `bin/` and `lib/`: the npm package.
- `python/packfetch/`: the Python package.
- `scripts/update-fastfetch.js`: the script that pins a fastfetch release in `fastfetch.json`.
- `scripts/build_wheels.py`: the script that builds the Python wheels into `dist/`.

To test and run packfetch from the repository, use these commands:

```sh
npm test
npm run test:python
node bin/packfetch.js
PYTHONPATH=python python3 -m packfetch
npm run build:wheels
```

To pin the latest fastfetch release, do these steps:

1. Run `npm run update-fastfetch`. To pin a specific release, add its tag, for example `npm run update-fastfetch -- 2.72.0`.
2. Compare `LICENSE` and `src/3rdparty` in the fastfetch repository between the old tag and the new tag. If they changed, update `THIRD_PARTY_NOTICES.md` and `licenses/`.
3. Run `npm test` and `npm run test:python`.
4. Increase the version in `package.json`. The Python package uses the same version.

## Release

The [release workflow](.github/workflows/release.yml) publishes packfetch to npm and to PyPI when you publish a GitHub release. The workflow uses trusted publishing, so you do not need a token in GitHub.

Do these steps one time:

1. On PyPI, open **Your account**, then **Publishing**. Add a pending trusted publisher with the project name `packfetch`, the owner `wojd0`, the repository `packfetch`, the workflow `release.yml`, and the environment `pypi`.
2. Publish the first npm version from your computer: run `npm login`, then `npm publish`.
3. On npmjs.com, open the package settings of `packfetch`. Add a trusted publisher with the repository `wojd0/packfetch` and the workflow `release.yml`. In **Allowed actions**, permit `npm publish`.

Then, for each release, do these steps:

1. Increase the version in `package.json`, and push the commit.
2. Create a GitHub release with the tag `v<version>`, for example `v1.0.1`.

## License

packfetch has the [MIT license](LICENSE). fastfetch also has the MIT license, with copyright by Linus Dierheimer and Carter Li.

The fastfetch builds also contain third-party components. The Windows build contains one module with the LGPL-2.1-or-later license. Refer to [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) for all notices.

packfetch is not an official fastfetch project.
