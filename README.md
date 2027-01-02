# Share and gone

Send text, an image, a short video, a document, a zip file or an Android app, get a QR code, one person picks it up, then it is deleted. It runs at
[shareandgone.com](https://shareandgone.com).

This page explains how it works, what you have to trust, and how to check that yourself.

## How it works

1. **The sender's browser** checks what is sent, makes a random token, and encrypts the content and its label (kind, name, size)
   with a key made from that token.
2. **The server** gets the encrypted bytes and an id, which is a hash of the token. It keeps them for at most an hour.
3. **The link** is `/p#token`. Browsers never send the part after the `#` to a server, so the server doesn't see the token.
4. **The receiver's browser** finds the item by its id. Opening the link only looks. The tap on the big button uses the one
   pickup, decrypts, checks the content again, and tells the server to delete it.

The encryption is AES-256-GCM, with a key derived by HKDF-SHA-256, using the Web Crypto of the browser. All of it is in
[public/shared/crypto.js](public/shared/crypto.js).

| Sent from | Encrypted by |
|---|---|
| The website | the browser |
| Android's Share menu | the phone, in the [service worker](public/sw.js) |
| iPhone's Share menu: links and texts up to 20,000 characters | the browser, which the shortcut opens |
| iPhone's Share menu: photos, videos, files and longer texts | **the server**, on arrival, because Apple's Shortcuts can't encrypt |

There is one more exception: an app that was installed on Android before the service worker existed uses the server too, until it
has been opened once.

## What you have to trust

- **That the pages are the ones in this repository.** They do the encrypting, so this is what matters most, and you can check it.
- **For the exceptions in the table: that the server runs this code.** You can check that GitHub built the image from this source.
  You can't check from outside that this image is the one running. No website can prove that without special hardware.
- **Even so, the server sees** when something is sent and picked up, how large it is, and the IP addresses. Logs are kept for one day.
- **It is not a virus scanner.** The checks in [public/shared/kinds](public/shared/kinds/index.js) refuse programs, archives and
  documents that can run something, by looking at the bytes. Zip files and Android apps (APK) are the exception: they are taken
  without checking what is in them, and the receiver is warned before the pickup. The receiver's browser repeats them, so a sender can't skip them.
  A PDF with a password can't be looked into.

## Counting visits

Three things are counted: page views, `item_sent` and `item_picked_up`. That is done by [Tomtally](https://tomtally.com/privacy). A script from another site could read what you type and the
key in your link, so this one can't change unnoticed: [views/parts/counting.html](views/parts/counting.html) holds the fingerprint
of the version that was read, and browsers refuse any other. That version sends the page (`/`, `/s` or `/p`, never the part after
the `#`) and those two names, with nothing about what was sent.

When Tomtally changes its script, counting stops until someone has read the new version and updated the fingerprint. `npm run check-live`
says so. To get the new one: `curl -s https://tomtally.com/tomtally.js | openssl dgst -sha384 -binary | base64`.

## Check it yourself

The foot of the page shows which version is online. You need Git, Node.js 26 and the GitHub CLI.

Compare every page and script of the live site with the source of that version:

```sh
git clone https://github.com/harmjanluth/shareandgone && cd shareandgone
git checkout "$(curl -s https://shareandgone.com/version.json | node -p 'JSON.parse(require("fs").readFileSync(0)).version')"
npm run check-live
```

Check that GitHub built the image from that same commit:

```sh
gh attestation verify "oci://ghcr.io/harmjanluth/shareandgone:$(git rev-parse HEAD)" --repo harmjanluth/shareandgone
```

`public/send.shortcut`, the iPhone shortcut, is signed by Apple and can't be read directly. After adding it, open it in the
Shortcuts app to see its steps, and compare them with [scripts/build-shortcut.mjs](scripts/build-shortcut.mjs).

## Where everything is

| Folder | What it does |
|---|---|
| `public/shared/` | Runs in the browser and on the server: encryption, packing and unpacking, the file checks, the error messages |
| `public/` | The scripts of each page, styles, icons and the service worker. `vendor/` is borrowed code, compared with the original by a test |
| `views/` | The HTML pages. `views/parts/` is what they share |
| `server/` | `app.mjs` the API, `store.mjs` the storage, `limits.mjs` against overuse, `pages.mjs` the pages, `main.mjs` starts it |
| `scripts/` | The iPhone shortcut, the live check, and putting it online |
| `test/` | The tests |

What can be sent is listed once, in `public/shared/kinds/types.js`. The home page also describes it in words. How the receiver
gets each type, on each device, is decided in [public/offer.js](public/offer.js).

## Working on it

- `npm ci`, then `npm start` runs it on http://localhost:8080 with everything in memory.
- `npm test` checks the encryption, the file checks, the server and the storage. `npm run test:browser` walks the whole road in Chrome.
- Settings for the server: `PORT`, `APP_NAME`, `BASE_URL`, `BUCKET` (without it: memory), `TTL_MINUTES` (60), `HTTP2` (`1` on Cloud Run, which then
  takes more than 32 MB at once).
- The server counts what it costs, and stops before €10 a month: first large files, then sending, then everything. Prices and
  amounts are in [server/budget.mjs](server/budget.mjs). It can't refuse the cost of being called itself, so also set a spend cap on
  Cloud Run at Google. One visitor can send 1 GB an hour, and everyone together 10 GB a day.
- The home page promises what happens to the data. If you change the hour, the retry time, the clean-up or the log retention,
  change that text too.

## Putting it online

It runs on Cloud Run in the Netherlands, with one bucket.

1. Once: `ACCOUNT=… PROJECT=… ./scripts/setup.sh`.
2. After a change to the shortcut, the name or the address: `npm run shortcut -- https://example.com "Name"`, on a Mac, and commit
   the result. People must then add it to their iPhone again.
3. Tag a version: `git tag v1.2.3 && git push origin v1.2.3`. GitHub builds and signs it.
4. `ACCOUNT=… PROJECT=… BASE_URL=https://example.com ./scripts/deploy.sh` checks the signature and puts that image online.
