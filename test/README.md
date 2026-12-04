# Tests

`preview-button.test.js` reproduces the hover-preview bug in jsdom: YouTube's shared
`ytd-video-preview` overlay covers the thumbnail button, so the script must mirror a
button into the overlay and keep it bound to the previewed video.

Run (needs Node and jsdom installed somewhere on NODE_PATH or in this folder):

    npm install jsdom
    node test/preview-button.test.js youtube-subscriptions-watch-later.user.js
