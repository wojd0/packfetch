# boxfetch

[![npm](https://img.shields.io/npm/v/boxfetch)](https://www.npmjs.com/package/boxfetch)
[![PyPI](https://img.shields.io/pypi/v/boxfetch)](https://pypi.org/project/boxfetch/)
[![CI](https://github.com/wojd0/boxfetch/actions/workflows/ci.yml/badge.svg)](https://github.com/wojd0/boxfetch/actions/workflows/ci.yml)
[![license](https://img.shields.io/github/license/wojd0/boxfetch)](LICENSE)

Show the system information summary of your machine with one command:

```sh
npx boxfetch
uvx boxfetch
pipx run boxfetch
```

boxfetch is a small npm package and Python package for [fastfetch](https://github.com/fastfetch-cli/fastfetch). You do not need to install fastfetch first. You only need Node.js 20 or later, or Python 3.9 or later.

## How it works

Each boxfetch version pins one fastfetch version in [`fastfetch.json`](fastfetch.json). This file also contains the SHA-256 checksum of each fastfetch build. boxfetch uses only the official builds from the fastfetch GitHub release.

The Python package is a set of wheels. Each wheel contains the fastfetch build for one platform. pip, pipx, and uv select the correct wheel for your system, so boxfetch does not download at runtime.

The npm package does not contain fastfetch. At the first start, it does these steps:

1. It finds the fastfetch build for your operating system and CPU.
2. It downloads that build from the fastfetch GitHub release. The download is approximately 1.5 MB.
3. It compares the SHA-256 checksum of the download with the checksum in `fastfetch.json`. If the checksums are different, boxfetch stops.
4. It extracts the build into a cache directory. The next starts do not download it again.

Then boxfetch starts fastfetch with your arguments, and gives back the exit code of fastfetch. Both packages have no dependencies and no install scripts.

## Usage

boxfetch sends all arguments to fastfetch:

```sh
npx boxfetch --logo none
uvx boxfetch -c examples/2
pipx run boxfetch --list-presets
npx boxfetch --help
```

To use boxfetch more frequently, install it:

```sh
npm install --global boxfetch
uv tool install boxfetch
pipx install boxfetch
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

On Linux x64 and arm64 with glibc older than 2.34, boxfetch uses the `polyfilled` fastfetch build. This build also operates on old distributions.

The official fastfetch builds for macOS operate only on the macOS version of the fastfetch build machine or later. For fastfetch 2.70 and later, this version is macOS 26. On an earlier macOS version, install fastfetch with Homebrew: `brew install fastfetch`. boxfetch then uses that fastfetch.

If your platform is not in the table, install fastfetch with your package manager. boxfetch then uses the `fastfetch` executable from your `PATH`. You can also set `BOXFETCH_BINARY` to the fastfetch executable.

On a platform without a Python wheel, pip installs the platform-independent wheel. This wheel downloads fastfetch at the first start, the same as the npm package.

## Configuration

| Environment variable | Effect |
| --- | --- |
| `BOXFETCH_BINARY` | Sets the path of a fastfetch executable. boxfetch does not use its own fastfetch build. |
| `BOXFETCH_CACHE_DIR` | Sets the cache directory for downloads. |
| `BOXFETCH_DOWNLOAD_BASE` | Sets a mirror URL for downloads. The mirror must contain the same files as the fastfetch GitHub release. boxfetch still checks the checksums. |
| `BOXFETCH_TARGET` | Sets the fastfetch build, for example `linux-amd64-polyfilled`. The keys of the `assets` object in [`fastfetch.json`](fastfetch.json) are the possible values. |

The default cache directory is:

- Linux and other Unix systems: `$XDG_CACHE_HOME/boxfetch`, or `~/.cache/boxfetch`
- macOS: `~/Library/Caches/boxfetch`
- Windows: `%LOCALAPPDATA%\boxfetch\Cache`

To remove the downloaded builds, delete the cache directory.

## Development

The repository contains these parts:

- `bin/` and `lib/`: the npm package.
- `python/boxfetch/`: the Python package.
- `scripts/update-fastfetch.js`: the script that pins a fastfetch release in `fastfetch.json`.
- `scripts/build_wheels.py`: the script that builds the Python wheels into `dist/`.

To test and run boxfetch from the repository, use these commands:

```sh
npm test
npm run test:python
node bin/boxfetch.js
PYTHONPATH=python python3 -m boxfetch
npm run build:wheels
```

To pin the latest fastfetch release, do these steps:

1. Run `npm run update-fastfetch`. To pin a specific release, add its tag, for example `npm run update-fastfetch -- 2.72.0`.
2. Run `npm test` and `npm run test:python`.
3. Increase the version in `package.json`. The Python package uses the same version.

## Release

The [release workflow](.github/workflows/release.yml) publishes boxfetch to npm and to PyPI when you publish a GitHub release. The workflow uses trusted publishing, so you do not need a token in GitHub.

Do these steps one time:

1. On PyPI, open **Your account**, then **Publishing**. Add a pending trusted publisher with the project name `boxfetch`, the owner `wojd0`, the repository `boxfetch`, the workflow `release.yml`, and the environment `pypi`.
2. Publish the first npm version from your computer: run `npm login`, then `npm publish`.
3. On npmjs.com, open the package settings of `boxfetch`. Add a trusted publisher with the repository `wojd0/boxfetch` and the workflow `release.yml`.

Then, for each release, do these steps:

1. Increase the version in `package.json`, and push the commit.
2. Create a GitHub release with the tag `v<version>`, for example `v1.0.1`.

## License

boxfetch has the [MIT license](LICENSE). fastfetch also has the MIT license. Refer to [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

boxfetch is not an official fastfetch project.
