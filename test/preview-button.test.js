// Reproduces: Watch Later button is hidden under YouTube's hover preview overlay.
// Run: node preview-button.test.js <path-to-userscript>
const fs = require('fs');
const path = require('path');
const { JSDOM } = require('jsdom');

const scriptPath = process.argv[2];
if (!scriptPath) { console.error('usage: node preview-button.test.js <userscript>'); process.exit(2); }
const userscript = fs.readFileSync(path.resolve(scriptPath), 'utf8');

const VIDEO_A = 'aaaaaaaaaaa';
const VIDEO_B = 'bbbbbbbbbbb';

function item(videoId) {
    return `
    <ytd-rich-item-renderer>
      <yt-lockup-view-model>
        <div class="yt-lockup-view-model__content-image">
          <a class="yt-lockup-view-model__content-image" href="/watch?v=${videoId}">
            <yt-thumbnail-view-model><img></yt-thumbnail-view-model>
          </a>
        </div>
      </yt-lockup-view-model>
    </ytd-rich-item-renderer>`;
}

// Mirrors YouTube's markup: items in the grid, ONE shared preview element outside the items.
const html = `<!doctype html><html><head></head><body>
<ytd-app>
  <ytd-rich-grid-renderer>
    <div id="contents">${item(VIDEO_A)}${item(VIDEO_B)}</div>
    <div id="preview">
      <ytd-video-preview id="video-preview" class="style-scope ytd-rich-grid-renderer">
        <div id="video-preview-container">
          <a id="media-container-link" href="/watch?v=${VIDEO_A}">
            <div id="media-container"><div id="player-container"></div></div>
          </a>
        </div>
      </ytd-video-preview>
    </div>
  </ytd-rich-grid-renderer>
</ytd-app>
</body></html>`;

const dom = new JSDOM(html, {
    url: 'https://www.youtube.com/feed/subscriptions',
    runScripts: 'outside-only',
    pretendToBeVisual: true,
});
const { window } = dom;
// No SAPISID cookie -> API calls short-circuit to "not in Watch Later" without network.
window.fetch = async () => { throw new Error('network disabled in test'); };

const sleep = (ms) => new Promise(r => setTimeout(r, ms));
let failures = 0;
const assert = (cond, msg) => { if (cond) console.log('  ok   -', msg); else { failures++; console.log('  FAIL -', msg); } };

(async () => {
    window.eval(userscript);
    await sleep(350); // let the initial scan + status check settle

    const doc = window.document;
    const preview = doc.querySelector('ytd-video-preview');

    console.log('Baseline: buttons on static thumbnails');
    const thumbButtons = doc.querySelectorAll('ytd-rich-item-renderer .yt-wl-custom-button');
    assert(thumbButtons.length === 2, 'one button per thumbnail');

    // The button's high z-index must stay local to its thumbnail. Without an
    // isolated stacking context it competes at page level and paints over
    // YouTube's miniplayer (z-index 2030) and search dropdown (masthead, 2020).
    console.log('Layering: button z-index is confined to its thumbnail');
    thumbButtons.forEach((button, i) => {
        const style = button.parentElement.getAttribute('style') || '';
        assert(/isolation:\s*isolate/.test(style), `thumbnail ${i + 1} container is an isolated stacking context`);
    });

    console.log('Hover: preview activates over video A');
    const itemA = doc.querySelectorAll('ytd-rich-item-renderer')[0];
    itemA.querySelector('img').dispatchEvent(new window.MouseEvent('mouseover', { bubbles: true }));
    preview.setAttribute('active', '');
    await sleep(350);

    let previewButton = preview.querySelector('.yt-wl-custom-button');
    assert(!!previewButton, 'a Watch Later button exists inside the preview overlay');
    assert(previewButton?.getAttribute('data-video-id') === VIDEO_A, 'preview button is for video A');

    console.log('Hover: preview switches to video B');
    const itemB = doc.querySelectorAll('ytd-rich-item-renderer')[1];
    itemB.querySelector('img').dispatchEvent(new window.MouseEvent('mouseover', { bubbles: true }));
    preview.querySelector('#media-container-link').setAttribute('href', `/watch?v=${VIDEO_B}`);
    await sleep(350);

    previewButton = preview.querySelector('.yt-wl-custom-button');
    assert(!!previewButton, 'preview button still present after switching videos');
    assert(previewButton?.getAttribute('data-video-id') === VIDEO_B, 'preview button is for video B');
    assert(preview.querySelectorAll('.yt-wl-custom-button').length === 1, 'exactly one button in the preview (no duplicates)');

    console.log('Click: preview button toggles state and keeps thumbnail button in sync');
    const thumbButtonB = itemB.querySelector('.yt-wl-custom-button');
    const clickEvent = new window.MouseEvent('click', { bubbles: true, cancelable: true });
    previewButton.dispatchEvent(clickEvent);
    // The optimistic update is synchronous, so check before any awaited API call settles.
    assert(clickEvent.defaultPrevented, 'click on preview button does not navigate the preview link');
    assert(previewButton.getAttribute('data-in-watch-later') === 'true', 'preview button shows added (optimistic)');
    assert(thumbButtonB.getAttribute('data-in-watch-later') === 'true', 'thumbnail button mirrors the new state');

    console.log('API failure (no session in test): both buttons revert together');
    await sleep(50);
    assert(previewButton.getAttribute('data-in-watch-later') === 'false', 'preview button reverted after failed API call');
    assert(thumbButtonB.getAttribute('data-in-watch-later') === 'false', 'thumbnail button reverted in sync');

    console.log(failures ? `\n${failures} assertion(s) FAILED` : '\nall assertions passed');
    window.close();
    process.exit(failures ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
