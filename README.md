# ClipQR Gnome Shell Extension
This simple GNOME extension adds a pop-out QR Code containing whatever text is in your clipboard. It's an easy way to share a link to your phone without any additional software.

Install from: https://extensions.gnome.org/extension/6697/clipqr/

![image](https://github.com/drien/gnome-shell-extension-clipqr/assets/2391118/1b706a2e-c510-4fd8-97c0-9fa8480d4e93)

## License

Copyright © 2024, [Adrien Delessert](https://a.drien.com/). Released under the [GPL-3.0](https://github.com/drien/gnome-shell-extension-clipqr/blob/main/LICENSE) License.

*The word "QR Code" is a registered trademark of DENSO WAVE INCORPORATED*

## Testing

Run the controlled tests in a disposable Docker container:

```sh
./tests/run-container.sh
```

This builds an Ubuntu 26.04 image with Node.js, GJS, GdkPixbuf, and the SVG
loader, then runs the tests with networking disabled. Only the extension and
test inputs enter the build context; local secrets and editor files are excluded.
No desktop session, display forwarding, or privileged container is required.
The image is retained for faster subsequent runs; the test container is removed.

To run directly on a development machine (Node.js 18+):

```sh
npm test
npm run test:native
npm run lint
```

`npm test` loads the real extension and QR encoder with simulated GNOME UI and
clipboard services. It controls callback delivery to reproduce late reads,
out-of-order reads, clipboard clearing/replacement, clipboard manager takeover,
disable, and file/PNG failures. It needs no npm dependencies. Node's experimental
VM module warning is expected.

`npm run test:native` runs the actual image/file helpers under GJS. It verifies
private file permissions, file contents, SVG rasterization, PNG decoding, failure
cleanup, and file descriptor counts across repeated opens. On Ubuntu/Debian,
install `gjs gir1.2-gdkpixbuf-2.0 librsvg2-common` first. The descriptor check uses
Linux `/proc/self/fd`. `npm run lint` requires `npm ci`.

These tests do not start GNOME Shell or exercise the compositor's real clipboard.
After reloading the extension, manually check copying a text QR into an image
application, reopening and copying it again, replacing it with a screenshot or
clearing the clipboard, and disabling the extension with its menu open. Check
Wayland/X11 and clipboard managers you support: a manager taking ownership
intentionally discards the QR cache, even if it preserves the PNG bytes.
