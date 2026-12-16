# jsfetch

[![npm](https://img.shields.io/npm/v/jsfetch)](https://www.npmjs.com/package/jsfetch)
[![CI](https://github.com/wojd0/jsfetch/actions/workflows/ci.yml/badge.svg)](https://github.com/wojd0/jsfetch/actions/workflows/ci.yml)
[![license](https://img.shields.io/npm/l/jsfetch)](LICENSE)

Show the system information summary of your machine with one command:

```sh
npx jsfetch
```

jsfetch is a small npm package for [fastfetch](https://github.com/fastfetch-cli/fastfetch). You do not need to install fastfetch first. You only need Node.js 20 or later.

## How it works

1. jsfetch finds the fastfetch build for your operating system and CPU.
2. At the first start, jsfetch downloads that build from the official fastfetch GitHub release.
3. jsfetch compares the SHA-256 checksum of the download with the checksum in [`fastfetch.json`](fastfetch.json). If the checksums are different, jsfetch stops.
4. jsfetch extracts the build into a cache directory. The next starts do not download it again.
5. jsfetch starts fastfetch with your arguments, and gives back the exit code of fastfetch.

Each jsfetch version pins one fastfetch version. The package has no dependencies and no install scripts. The download is approximately 1.5 MB.

## Usage

jsfetch sends all arguments to fastfetch:

```sh
npx jsfetch --logo none
npx jsfetch -c examples/2
npx jsfetch --list-presets
npx jsfetch --help
```

To use jsfetch more frequently, install it globally:

```sh
npm install --global jsfetch
jsfetch
```

For all fastfetch options, refer to the [fastfetch wiki](https://github.com/fastfetch-cli/fastfetch/wiki).

## Supported platforms

| Operating system | CPU architectures |
| --- | --- |
| Linux (glibc) | x64, arm64, arm (armv7l), ia32, ppc64le, riscv64, s390x |
| Linux (musl, for example Alpine) | x64 |
| macOS | x64, arm64 |
| Windows | x64, arm64 |
| Android (Termux) | arm64, x64, arm |
| FreeBSD, OpenBSD, NetBSD | x64 |
| Solaris, OmniOS | x64 |

On Linux x64 and arm64 with glibc older than 2.34, jsfetch uses the `polyfilled` fastfetch build. This build also operates on old distributions.

If your platform is not in the table, install fastfetch with your package manager. jsfetch then uses the `fastfetch` executable from your `PATH`. You can also set `JSFETCH_BINARY` to the fastfetch executable.

## Configuration

| Environment variable | Effect |
| --- | --- |
| `JSFETCH_CACHE_DIR` | Sets the cache directory. |
| `JSFETCH_DOWNLOAD_BASE` | Sets a mirror URL for the download. The mirror must contain the same files as the fastfetch GitHub release. jsfetch still checks the checksums. |
| `JSFETCH_BINARY` | Sets the path of a fastfetch executable. jsfetch does not download fastfetch. |
| `JSFETCH_TARGET` | Sets the fastfetch build, for example `linux-amd64-polyfilled`. The keys of the `assets` object in [`fastfetch.json`](fastfetch.json) are the possible values. |

The default cache directory is:

- Linux and other Unix systems: `$XDG_CACHE_HOME/jsfetch`, or `~/.cache/jsfetch`
- macOS: `~/Library/Caches/jsfetch`
- Windows: `%LOCALAPPDATA%\jsfetch\Cache`

To remove the downloaded builds, delete the cache directory.

## Development

```sh
npm test
node bin/jsfetch.js
```

To pin the latest fastfetch release, do these steps:

1. Run `npm run update-fastfetch`. To pin a specific release, add its tag, for example `npm run update-fastfetch -- 2.72.0`.
2. Run `npm test`.
3. Increase the jsfetch version in `package.json`.

## Release

The [release workflow](.github/workflows/release.yml) publishes the package to npm when you publish a GitHub release. The workflow uses npm trusted publishing, so you do not need an npm token in GitHub.

Do these steps one time:

1. Publish the first version from your computer: run `npm login`, then `npm publish`.
2. On npmjs.com, open the package settings of `jsfetch`.
3. Add a trusted publisher: GitHub Actions, repository `wojd0/jsfetch`, workflow `release.yml`.

Then, for each release, do these steps:

1. Increase the version in `package.json`, and push the commit.
2. Create a GitHub release with the tag `v<version>`, for example `v1.0.1`.

## License

jsfetch has the [MIT license](LICENSE). fastfetch also has the MIT license. Refer to [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

jsfetch is not an official fastfetch project.
