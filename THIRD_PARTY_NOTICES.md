# Third-party notices

packfetch uses the official builds of [fastfetch](https://github.com/fastfetch-cli/fastfetch). packfetch does not change the fastfetch executable.

- The npm package and the platform-independent Python wheel do not contain fastfetch. They download it from the fastfetch GitHub release.
- Each platform wheel contains the fastfetch build for that platform, without the `flashfetch` executable.

This file contains the fastfetch license and the notices for the third-party code in the fastfetch builds.

## fastfetch

```text
MIT License

Copyright (c) 2021-2023 Linus Dierheimer
Copyright (c) 2022-2026 Carter Li

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## Components in the fastfetch builds

| Component | License | Builds |
| --- | --- | --- |
| [yyjson](https://github.com/ibireme/yyjson) | MIT | All |
| [widecharwidth](https://github.com/ridiculousfish/widecharwidth) | Public domain | All |
| [libcpuid](https://github.com/anrieff/libcpuid) (CPU tables) | BSD-2-Clause | x86 |
| [Wayland protocols](https://gitlab.freedesktop.org/wayland/wayland-protocols) | MIT, MIT-CMU | Linux and BSD |
| Linux DRM headers | MIT | Linux and BSD |
| [OpenZFS](https://github.com/openzfs/zfs) (interface declarations) | CDDL-1.0 | Linux and BSD |
| [libsixel](https://github.com/saitoha/libsixel) | MIT and the notices below | macOS and Windows |
| [Lua](https://www.lua.org) (`lua55.dll`) | MIT | Windows |
| [AMD Display Library headers](https://github.com/GPUOpen-LibrariesAndSDKs/display-library) | MIT | Windows |
| [C++/WinRT](https://github.com/microsoft/cppwinrt) | MIT | Windows |
| [MinGW-w64 runtime](https://www.mingw-w64.org) | Refer to [MinGW-w64-runtime.txt](licenses/MinGW-w64-runtime.txt) | Windows |
| [PawnIO.Modules](https://github.com/namazso/PawnIO.Modules) (`IntelMSR.bin`) | LGPL-2.1-or-later | Windows |

The source code of each component is in the [fastfetch repository](https://github.com/fastfetch-cli/fastfetch) or at the link in the table. The OpenZFS declarations are in `src/detection/zpool/libzfs_simplified.h`, and the [CDDL-1.0](https://opensource.org/licenses/CDDL-1.0) applies to that file.

### PawnIO.Modules

The Windows `fastfetch.exe` contains the `IntelMSR.bin` module from PawnIO.Modules 0.2.12 as a resource. The module is not changed.

Copyright (C) 2025 namazso <admin@namazso.eu>

The module has the GNU Lesser General Public License, version 2.1 or later. The [licenses/pawnio](licenses/pawnio) directory contains the [license text](licenses/pawnio/COPYING), the module source code, and the upstream build steps. Each Windows wheel contains a copy of this directory.

### Components with the MIT license

```text
yyjson
Copyright (c) 2020 YaoYuan <ibireme@gmail.com>

Lua
Copyright (C) 1994-2026 Lua.org, PUC-Rio.

libsixel
Copyright (c) 2014-2016 Hayaki Saito
Copyright (c) 2014-2019 Hayaki Saito

AMD Display Library headers
Copyright (c) 2016 - 2022 Advanced Micro Devices, Inc. All rights reserved.

C++/WinRT
Copyright (c) Microsoft Corporation.

Wayland wl-output
Copyright © 2008-2011 Kristian Høgsberg
Copyright © 2010-2011 Intel Corporation
Copyright © 2012-2013 Collabora, Ltd.

Wayland xdg-output
Copyright © 2017 Red Hat Inc.

Wayland wp-color-management
Copyright 2019 Sebastian Wick
Copyright 2019 Erwin Burema
Copyright 2020 AMD
Copyright 2020-2024 Collabora, Ltd.
Copyright 2024 Xaver Hugl
Copyright 2022-2025 Red Hat, Inc.

Linux DRM headers
Copyright © 2023 Intel Corporation
Copyright 2003 Tungsten Graphics, Inc., Cedar Park, Texas. All Rights Reserved.
Copyright (C) The Asahi Linux Contributors
Copyright (C) 2018-2023 Collabora Ltd.
Copyright (C) 2014-2018 Broadcom

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

### libcpuid

```text
Copyright 2008  Veselin Georgiev,
Copyright 2023  Veselin Georgiev,
anrieffNOSPAM @ mgail_DOT.com (convert to gmail)

Redistribution and use in source and binary forms, with or without
modification, are permitted provided that the following conditions
are met:

1. Redistributions of source code must retain the above copyright
   notice, this list of conditions and the following disclaimer.
2. Redistributions in binary form must reproduce the above copyright
   notice, this list of conditions and the following disclaimer in the
   documentation and/or other materials provided with the distribution.

THIS SOFTWARE IS PROVIDED BY THE AUTHOR ``AS IS'' AND ANY EXPRESS OR
IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE IMPLIED WARRANTIES
OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR PURPOSE ARE DISCLAIMED.
IN NO EVENT SHALL THE AUTHOR BE LIABLE FOR ANY DIRECT, INDIRECT,
INCIDENTAL, SPECIAL, EXEMPLARY, OR CONSEQUENTIAL DAMAGES (INCLUDING, BUT
NOT LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR SERVICES; LOSS OF USE,
DATA, OR PROFITS; OR BUSINESS INTERRUPTION) HOWEVER CAUSED AND ON ANY
THEORY OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY, OR TORT
(INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE OF
THIS SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.
```

### KDE output device protocol

```text
Copyright 2008-2011 Kristian Høgsberg
Copyright 2010-2011 Intel Corporation
Copyright 2012-2013 Collabora, Ltd.
Copyright 2015 Sebastian Kügler <sebas@kde.org>
Copyright 2021 Méven Car <meven.car@enioka.com>

By obtaining, using, and/or copying this software and/or its associated documentation, you agree that you have read, understood, and will comply with the following terms and conditions:

Permission to use, copy, modify, and distribute this software and its associated documentation for any purpose and without fee is hereby granted, provided that the above copyright notice appears in all copies, and that both that copyright notice and this permission notice appear in supporting documentation, and that the name of the copyright holder not be used in advertising or publicity pertaining to distribution of the software without specific, written prior permission.

THE COPYRIGHT HOLDER DISCLAIM ALL WARRANTIES WITH REGARD TO THIS SOFTWARE, INCLUDING ALL IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS. IN NO EVENT SHALL THE COPYRIGHT HOLDER BE LIABLE FOR ANY SPECIAL, INDIRECT OR CONSEQUENTIAL DAMAGES OR ANY DAMAGES WHATSOEVER RESULTING FROM THE LOSS OF USE, DATA OR PROFITS, WHETHER IN AN ACTION OF CONTRACT, NEGLIGENCE OR OTHER TORTIOUS ACTION, ARISING OUT OF OR IN CONNECTION WITH THE USE OR PERFORMANCE OF THIS SOFTWARE.
```

### libsixel color quantization

```text
src/quant.c is derived from ppmquant, originally by Jef Poskanzer.

Copyright (C) 1989, 1991 by Jef Poskanzer.
Copyright (C) 2001 by Bryan Henderson.

Permission to use, copy, modify, and distribute this software and its
documentation for any purpose and without fee is hereby granted, provided
that the above copyright notice appear in all copies and that both that
copyright notice and this permission notice appear in supporting
documentation.  This software is provided "as is" without express or
implied warranty.
```

### libsixel encoder

A part of libsixel comes from "sixel" (2014-3-2) by kmiya. Its license permits use, distribution, and changes without restriction.
