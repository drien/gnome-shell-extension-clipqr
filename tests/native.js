// SPDX-License-Identifier: GPL-2.0-or-later
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import GdkPixbuf from 'gi://GdkPixbuf';
import QRCode from '../vendor/qrcode.js';
import {createSvgFile, svgToPng} from '../qrImage.js';

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

const svg = new QRCode({content: 'https://example.com/native-test', width: 256, height: 256}).svg();
const file = createSvgFile(svg);
try {
  const info = file.query_info('unix::mode', Gio.FileQueryInfoFlags.NONE, null);
  assert((info.get_attribute_uint32('unix::mode') & 0o777) === 0o600, 'SVG must have 0600 permissions');
  const [ok, content] = file.load_contents(null);
  assert(ok && new TextDecoder().decode(content) === svg, 'SVG bytes must round-trip');
  console.log('PASS: native SVG write, private permissions, and contents');
} finally {
  file.delete(null);
}
assert(!file.query_exists(null), 'SVG must be removable immediately after creation');

const bytes = svgToPng(svg);
const signature = [...bytes.get_data().slice(0, 8)].join(',');
assert(signature === '137,80,78,71,13,10,26,10', 'Expected PNG bytes');
const stream = Gio.MemoryInputStream.new_from_bytes(bytes);
try {
  const image = GdkPixbuf.Pixbuf.new_from_stream(stream, null);
  assert(image.width === 256 && image.height === 256, 'PNG dimensions must be preserved');
} finally {
  stream.close(null);
}
console.log('PASS: native SVG rasterization and PNG decoding');

// FD counts catch forgotten new_tmp() streams even when the SVG is unlinked.
function countFds() {
  const enumerator = Gio.File.new_for_path('/proc/self/fd').enumerate_children('standard::name', 0, null);
  let count = 0;
  try {
    while (enumerator.next_file(null)) count++;
  } finally {
    enumerator.close(null);
  }
  return count;
}
const before = countFds();
for (let i = 0; i < 50; i++) {
  createSvgFile(svg).delete(null);
}
const after = countFds();
assert(after <= before + 1, `File descriptors leaked: ${before} -> ${after}`);
console.log('PASS: repeated creation leaves no open temporary-file descriptors');

// Exercise write failure with a real private stream and injected output error.
const original = Gio.File.new_tmp;
let failedFile, failedStream;
Gio.File.new_tmp = template => {
  [failedFile, failedStream] = original(template);
  return [failedFile, {
    get_output_stream() { return {write_all() { throw new Error('Injected write failure'); }}; },
    close: cancellable => failedStream.close(cancellable),
  }];
};
try {
  let threw = false;
  try { createSvgFile(svg); } catch (error) { threw = error.message === 'Injected write failure'; }
  assert(threw, 'Original write error must propagate');
  assert(failedStream.is_closed(), 'Failed write must close its stream');
  assert(!failedFile.query_exists(null), 'Failed write must delete the incomplete file');
} finally {
  Gio.File.new_tmp = original;
  if (failedFile?.query_exists(null)) failedFile.delete(null);
}
console.log('PASS: write failure closes stream and removes incomplete SVG');

// GLib.Bytes is the native clipboard payload type.
assert(bytes instanceof GLib.Bytes, 'PNG must be returned as GLib.Bytes');
