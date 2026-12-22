// SPDX-License-Identifier: GPL-2.0-or-later
const assert = require('node:assert/strict');
const {readFile} = require('node:fs/promises');
const {resolve} = require('node:path');
const {test} = require('node:test');
const vm = require('node:vm');

// Run the actual extension module, substituting only its GNOME environment.
// Reads are deliberately queued so tests can reproduce clipboard transfer races.
async function setup() {
  class Signals {
    constructor() { this.handlers = new Map(); this.nextId = 0; }
    connect(name, fn) { const id = ++this.nextId; this.handlers.set(id, {name, fn}); return id; }
    disconnect(id) { assert.ok(this.handlers.delete(id)); }
    emit(name, ...args) {
      for (const handler of [...this.handlers.values()]) {
        if (handler.name === name) handler.fn(this, ...args);
      }
    }
  }
  class Widget extends Signals {
    constructor() { super(); this.visible = true; }
    set_style(style) { this.style = style; }
  }
  class Menu extends Signals {
    constructor() {
      super(); this.items = []; this.children = []; this.isOpen = false;
      this.box = {add_child: child => this.children.push(child)};
    }
    addMenuItem(item) { this.items.push(item); }
    open() { this.isOpen = true; this.emit('open-state-changed', true); }
    close() { this.isOpen = false; this.emit('open-state-changed', false); }
  }
  class Button extends Widget {
    constructor(...args) { super(); this._init(...args); }
    _init() {
      this.menu = new Menu();
      this.connect('destroy', () => this.menu.close());
    }
    add_child() {}
    destroy() { this.emit('destroy'); }
  }
  class Item extends Widget {
    constructor(label) { super(); this.label = label; }
  }
  const reads = [], files = [], warnings = [];
  const selection = new Signals();
  selection.set_owner = (type, source) => {
    selection.owner = source;
    selection.emit('owner-changed', type, source);
  };
  const options = {failFile: false, failPng: false, failDelete: false};
  const context = vm.createContext({
    TextEncoder,
    global: {display: {get_selection: () => selection}},
    console: {warn: (...args) => warnings.push(args)},
  });
  let indicator;
  const mocks = {
    'gi://GObject': {default: {registerClass: C => C}},
    'gi://Gio': {default: {icon_new_for_string() {}}},
    'gi://Meta': {default: {
      SelectionType: {CLIPBOARD: 1},
      SelectionSourceMemory: {new: (mime, bytes) => ({mime, bytes})},
    }},
    'gi://St': {default: {
      Icon: Widget, Widget, ClipboardType: {CLIPBOARD: 1},
      Clipboard: {get_default: () => ({get_text: (type, cb) => reads.push(cb)})},
    }},
    'resource:///org/gnome/shell/extensions/extension.js': {
      Extension: class {}, gettext: s => s,
    },
    'resource:///org/gnome/shell/ui/main.js': {
      panel: {addToStatusArea: (uuid, value) => { indicator = value; }},
    },
    'resource:///org/gnome/shell/ui/panelMenu.js': {Button},
    'resource:///org/gnome/shell/ui/popupMenu.js': {PopupMenuItem: Item},
    './qrImage.js': {
      createSvgFile(svg) {
        if (options.failFile) throw new Error('Disk full');
        const file = {svg, deleted: false, get_uri: () => 'file:///tmp/test',
          delete() { if (options.failDelete) throw new Error('Permission denied'); this.deleted = true; }};
        files.push(file); return file;
      },
      svgToPng(svg) { if (options.failPng) throw new Error('PNG failed'); return svg; },
    },
  };
  const root = resolve(__dirname, '..');
  const module = new vm.SourceTextModule(await readFile(resolve(root, 'extension.js'), 'utf8'), {context});
  await module.link(async specifier => {
    if (specifier === './vendor/qrcode.js') {
      return new vm.SourceTextModule(await readFile(resolve(root, 'vendor/qrcode.js'), 'utf8'), {context});
    }
    assert.ok(mocks[specifier], `Unexpected import ${specifier}`);
    const exports = mocks[specifier];
    return new vm.SyntheticModule(Object.keys(exports), function () {
      for (const [key, value] of Object.entries(exports)) this.setExport(key, value);
    }, {context});
  });
  await module.evaluate();
  const extension = new module.namespace.default();
  extension.path = root; extension.uuid = 'test'; extension.enable();
  const menu = indicator.menu;
  const copy = menu.items.find(item => item.label === 'Copy QR Code image');
  return {
    menu, copy, selection, files, reads, options, warnings, extension,
    reply(text, index = 0) { reads.splice(index, 1)[0](null, text); },
    change(owner = {}) { selection.set_owner(1, owner); },
    copyImage() { copy.emit('activate'); menu.close(); },
    visibleLabels() { return menu.items.filter(item => item.visible).map(item => item.label); },
  };
}

for (const clipboard of [null, {mime: 'image/png'}, {mime: 'text/plain'}]) {
  test(`external clipboard owner clears cached QR (${JSON.stringify(clipboard)})`, async () => {
    const h = await setup();
    h.menu.open(); h.reply('secret'); h.copyImage();
    const ownSource = h.selection.owner;
    assert.equal(ownSource.mime, 'image/png');
    h.menu.open();
    assert.equal(h.reads.length, 0, 'our own source reuses QR');
    h.menu.close(); h.change(clipboard); h.menu.open(); h.reply(null);
    assert.deepEqual(h.visibleLabels(), ['The clipboard contains no text.']);
    assert.ok(h.files.every(file => file.deleted));
    h.extension.disable();
  });
}

test('never retains a QR merely because text was viewed', async () => {
  const h = await setup();
  h.menu.open(); h.reply('secret'); h.menu.close();
  h.menu.open(); h.reply(null);
  assert.deepEqual(h.visibleLabels(), ['The clipboard contains no text.']);
  h.extension.disable();
});

test('external owner change while open removes old QR and ignores pending reads', async () => {
  const h = await setup();
  h.menu.open(); h.change();
  h.reply('stale secret');
  assert.equal(h.files.length, 0);
  h.reply('current');
  assert.equal(h.files.length, 1);
  h.change(null);
  assert.equal(h.files[0].deleted, true);
  h.reply(null);
  assert.deepEqual(h.visibleLabels(), ['The clipboard contains no text.']);
  h.extension.disable();
});

test('closing and reopening discards out-of-order replies', async () => {
  const h = await setup();
  h.menu.open(); h.menu.close(); h.menu.open();
  h.reply('current', 1); h.reply('stale');
  assert.equal(h.files.length, 1);
  h.menu.close(); assert.equal(h.files[0].deleted, true);
  h.extension.disable();
});

test('late reply after close or disable cannot create files', async () => {
  const h = await setup();
  h.menu.open(); h.menu.close(); h.reply('secret');
  assert.equal(h.files.length, 0);
  h.menu.open(); h.extension.disable(); h.reply('late secret');
  assert.equal(h.files.length, 0);
  assert.equal(h.selection.handlers.size, 0);
});

test('disable cleans an open menu file and detaches clipboard listener', async () => {
  const h = await setup();
  h.menu.open(); h.reply('secret'); h.extension.disable();
  assert.ok(h.files.every(file => file.deleted));
  assert.equal(h.selection.handlers.size, 0);
});

test('oversized clipboard text cannot resurrect a previous QR', async () => {
  const h = await setup();
  h.menu.open(); h.reply('secret'); h.copyImage(); h.change();
  h.menu.open(); h.reply('x'.repeat(5000));
  assert.deepEqual(h.visibleLabels(), ['The clipboard contents is too large to make into a QR Code.']);
  h.menu.close(); h.change(null); h.menu.open(); h.reply(null);
  assert.deepEqual(h.visibleLabels(), ['The clipboard contains no text.']);
  h.extension.disable();
});

test('file and PNG errors are contained; failed copy does not claim clipboard', async () => {
  const h = await setup();
  h.options.failFile = true; h.menu.open(); h.reply('secret');
  assert.deepEqual(h.visibleLabels(), ['Unable to display the QR Code.']);
  h.menu.close(); h.options.failFile = false; h.menu.open(); h.reply('secret');
  h.options.failPng = true; h.copyImage();
  assert.equal(h.selection.owner, undefined);
  h.menu.open(); h.reply(null);
  assert.deepEqual(h.visibleLabels(), ['The clipboard contains no text.']);
  h.extension.disable();
});

test('PRIMARY selection changes do not invalidate our clipboard image', async () => {
  const h = await setup();
  h.menu.open(); h.reply('secret'); h.copyImage();
  h.selection.emit('owner-changed', 0, {});
  h.menu.open(); assert.equal(h.reads.length, 0);
  assert.equal(h.copy.visible, true);
  h.extension.disable();
});


test('failed deletion is retried without losing track of the sensitive file', async () => {
  const h = await setup();
  h.menu.open(); h.reply('secret');
  h.options.failDelete = true; h.menu.close(); h.menu.open();
  assert.equal(h.files.length, 1, 'must not overwrite the tracked file');
  assert.deepEqual(h.visibleLabels(), ['Unable to display the QR Code.']);
  h.options.failDelete = false; h.extension.disable();
  assert.equal(h.files[0].deleted, true);
});

test('repeated image copies work, but an identical PNG from a new owner invalidates the cache', async () => {
  const h = await setup();
  h.menu.open(); h.reply('secret'); h.copyImage();
  const firstSource = h.selection.owner;
  h.menu.open(); h.copyImage();
  const secondSource = h.selection.owner;
  assert.notEqual(firstSource, secondSource);
  assert.equal(firstSource.bytes, secondSource.bytes);
  h.menu.open();
  assert.equal(h.reads.length, 0);
  assert.equal(h.copy.visible, true);
  h.menu.close();
  h.change({...secondSource});
  h.menu.open(); h.reply(null);
  assert.deepEqual(h.visibleLabels(), ['The clipboard contains no text.']);
  h.extension.disable();
});
