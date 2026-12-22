/* extension.js
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 2 of the License, or
 * (at your option) any later version.
 *
 * This program is distributed in the hope that it will be useful,
 * but WITHOUT ANY WARRANTY; without even the implied warranty of
 * MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
 * GNU General Public License for more details.
 *
 * You should have received a copy of the GNU General Public License
 * along with this program.  If not, see <http://www.gnu.org/licenses/>.
 *
 * SPDX-License-Identifier: GPL-2.0-or-later
 */
import GObject from 'gi://GObject';
import Gio from 'gi://Gio';
import Meta from 'gi://Meta';
import St from 'gi://St';

import {
  Extension,
  gettext as _,
} from 'resource:///org/gnome/shell/extensions/extension.js';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as PanelMenu from 'resource:///org/gnome/shell/ui/panelMenu.js';
import * as PopupMenu from 'resource:///org/gnome/shell/ui/popupMenu.js';

import QRCode from './vendor/qrcode.js';
import {createSvgFile, svgToPng} from './qrImage.js';

const Indicator = GObject.registerClass(
  class Indicator extends PanelMenu.Button {
    _init(extensionInfo) {

      super._init(0.0, _('ClipQR'));

      const icon = new St.Icon({
        style_class: 'system-status-icon',
      });
      icon.gicon = Gio.icon_new_for_string(
        `${extensionInfo.path}/resources/qr-code-symbolic.svg`
      );
      this.add_child(icon);

      let qrWidget;
      qrWidget = new St.Widget();
      this.menu.box.add_child(qrWidget);
      const emptyItem = new PopupMenu.PopupMenuItem(_('The clipboard contains no text.'), {
        can_focus: false,
        hover: false,
        activate: false,
      });
      this.menu.addMenuItem(emptyItem);

      const tooBigItem = new PopupMenu.PopupMenuItem(_('The clipboard contents is too large to make into a QR Code.'), {
        can_focus: false,
        hover: false,
        activate: false,
      });
      this.menu.addMenuItem(tooBigItem);

      const copyImageItem = new PopupMenu.PopupMenuItem(_('Copy QR Code image'));
      this.menu.addMenuItem(copyImageItem);

      const errorItem = new PopupMenu.PopupMenuItem(_('Unable to display the QR Code.'), {
        can_focus: false,
        hover: false,
        activate: false,
      });
      this.menu.addMenuItem(errorItem);

      const selection = global.display.get_selection();
      let file = null;
      let cachedSvg = null;
      let imageSource = null;
      let generation = 0;
      let disposed = false;

      const removeFile = () => {
        if (!file) {
          return true;
        }
        try {
          file.delete(null);
          file = null;
          return true;
        } catch (error) {
          console.warn('Failed to remove QR Code temporary file:', error);
          return false;
        }
      };

      const hideItems = () => {
        qrWidget.visible = false;
        qrWidget.set_style(null);
        emptyItem.visible = false;
        tooBigItem.visible = false;
        copyImageItem.visible = false;
        errorItem.visible = false;
      };

      const displaySvg = (svg) => {
        try {
          file = createSvgFile(svg);
          qrWidget.set_style(`
            background-image: url(${file.get_uri()});
            background-size: cover;
            width: 256px;
            height: 256px;
          `);
          qrWidget.visible = true;
          copyImageItem.visible = true;
        } catch (error) {
          removeFile();
          cachedSvg = null;
          errorItem.visible = true;
          console.warn('Failed to display QR Code:', error);
        }
      };

      const refresh = () => {
        const request = ++generation;
        if (disposed) {
          return;
        }
        hideItems();
        const removed = removeFile();
        if (!this.menu.isOpen) {
          return;
        }

        if (!removed) {
          cachedSvg = null;
          errorItem.visible = true;
          return;
        }

        // Only our exact selection source permits reuse. An unrelated image,
        // clipboard clear, or clipboard manager takeover invalidates the cache.
        if (imageSource && cachedSvg) {
          displaySvg(cachedSvg);
          return;
        }
        cachedSvg = null;
        St.Clipboard.get_default().get_text(St.ClipboardType.CLIPBOARD, (clipboard, text) => {
          if (disposed || request !== generation || !this.menu.isOpen) {
            return;
          }
          if (!text) {
            emptyItem.visible = true;
            return;
          }

          let qrCode;
          try {
            qrCode = new QRCode({
              content: text,
              padding: 1,
              width: 256,
              height: 256,
              color: '#000000',
              background: '#ffffff',
              ecl: 'M',
            });
          } catch (error) {
            console.warn('Got error generating QR Code:', error);
            tooBigItem.visible = true;
            return;
          }
          cachedSvg = qrCode.svg();
          displaySvg(cachedSvg);
        });
      };

      copyImageItem.connect('activate', () => {
        if (disposed || !cachedSvg) {
          return;
        }
        try {
          // Keep the source object so owner-changed can distinguish our PNG
          // from every other clipboard owner, even one offering identical bytes.
          const source = Meta.SelectionSourceMemory.new('image/png', svgToPng(cachedSvg));
          imageSource = source;
          selection.set_owner(Meta.SelectionType.CLIPBOARD, source);
        } catch (error) {
          console.warn('Failed to copy QR Code as image:', error);
        }
      });

      const ownerChangedId = selection.connect('owner-changed', (manager, type, owner) => {
        if (type !== Meta.SelectionType.CLIPBOARD || disposed) {
          return;
        }
        ++generation;
        if (imageSource && owner === imageSource) {
          return;
        }
        imageSource = null;
        cachedSvg = null;
        refresh();
      });

      this.menu.connect('open-state-changed', () => {
        refresh();
        // Text-derived state is only retained across closes for our own PNG.
        if (!this.menu.isOpen && !imageSource) {
          cachedSvg = null;
        }
      });

      this.connect('destroy', () => {
        disposed = true;
        ++generation;
        selection.disconnect(ownerChangedId);
        cachedSvg = null;
        imageSource = null;
        removeFile();
      });
    }
  },
);

export default class ClipQRExtension extends Extension {
  enable() {
    this._indicator = new Indicator(this);
    Main.panel.addToStatusArea(this.uuid, this._indicator);
  }

  disable() {
    this._indicator.destroy();
    this._indicator = null;
  }
}
