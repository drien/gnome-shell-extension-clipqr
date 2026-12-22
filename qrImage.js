// SPDX-License-Identifier: GPL-2.0-or-later
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import GdkPixbuf from 'gi://GdkPixbuf';

// Write through the original private stream: replacing the file can discard
// new_tmp()'s 0600 permissions. Always close the stream, including on failure.
export function createSvgFile(svg) {
  const [file, stream] = Gio.File.new_tmp('clipqrXXXXXX');
  try {
    try {
      stream.get_output_stream().write_all(new TextEncoder().encode(svg), null);
    } finally {
      stream.close(null);
    }
    return file;
  } catch (error) {
    try {
      file.delete(null);
    } catch (cleanupError) {
      console.warn('Failed to remove incomplete QR Code file:', cleanupError);
    }
    throw error;
  }
}

export function svgToPng(svg) {
  const stream = Gio.MemoryInputStream.new_from_bytes(
    GLib.Bytes.new(new TextEncoder().encode(svg)),
  );
  try {
    const pixbuf = GdkPixbuf.Pixbuf.new_from_stream(stream, null);
    const [success, buffer] = pixbuf.save_to_bufferv('png', [], []);
    if (!success) {
      throw new Error('PNG encoding failed');
    }
    return GLib.Bytes.new(buffer);
  } finally {
    stream.close(null);
  }
}
