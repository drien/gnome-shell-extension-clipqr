FROM ubuntu:26.04
RUN apt-get update \
    && DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends \
        nodejs gjs gir1.2-gdkpixbuf-2.0 librsvg2-common \
    && rm -rf /var/lib/apt/lists/*
WORKDIR /clipqr
COPY extension.js qrImage.js ./
COPY vendor/qrcode.js ./vendor/qrcode.js
COPY tests/extension.test.cjs tests/native.js ./tests/
CMD ["sh", "-c", "node --experimental-vm-modules --test tests/*.test.cjs && gjs -m tests/native.js"]
