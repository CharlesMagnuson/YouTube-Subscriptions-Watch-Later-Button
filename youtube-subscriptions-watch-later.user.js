// ==UserScript==
// @name         YouTube Subscriptions Watch Later Button
// @namespace    https://github.com/CharlesMagnuson/YouTube-Subscriptions-Watch-Later-Button
// @version      1.2
// @description  Adds a Watch Later button to videos on the YouTube subscriptions feed
// @author       CharlesMagnuson
// @match        https://www.youtube.com/*
// @grant        none
// @run-at       document-idle
// @updateURL    https://raw.githubusercontent.com/CharlesMagnuson/YouTube-Subscriptions-Watch-Later-Button/main/youtube-subscriptions-watch-later.user.js
// @downloadURL  https://raw.githubusercontent.com/CharlesMagnuson/YouTube-Subscriptions-Watch-Later-Button/main/youtube-subscriptions-watch-later.user.js
// ==/UserScript==

/*
╔══════════════════════════════════════════════════════════════════════════════╗
║                    YOUTUBE SUBSCRIPTIONS WATCH LATER                         ║
║                              Version 1.2                                     ║
╠══════════════════════════════════════════════════════════════════════════════╣
║  PURPOSE:                                                                    ║
║  Adds a "Watch Later" button overlay to video thumbnails on the YouTube      ║
║  subscriptions feed (/feed/subscriptions). This replicates the functionality ║
║  that exists on channel pages but is mysteriously absent from the sub feed.  ║
║                                                                              ║
║  HOW IT WORKS:                                                               ║
║  1. Monitors for video elements appearing on the subscriptions feed          ║
║  2. Injects a Watch Later button on each thumbnail (top-left corner)         ║
║  3. Mirrors the button into YouTube's hover-preview overlay                  ║
║     (ytd-video-preview) so it stays visible while the preview plays          ║
║  4. Uses YouTube's internal API to add/remove videos from Watch Later        ║
║  5. Authenticates using your existing YouTube session (SAPISIDHASH)          ║
║                                                                              ║
║  BUTTON STATES:                                                              ║
║  - Clock icon (hollow): Video is NOT in Watch Later                          ║
║  - Checkmark icon (green bg): Video IS in Watch Later                        ║
║                                                                              ║
║  SECURITY NOTES:                                                             ║
║  - Only runs on youtube.com (verified by @match directive)                   ║
║  - Uses your existing authenticated session - no credentials stored          ║
║  - All API calls go to official YouTube endpoints                            ║
╚══════════════════════════════════════════════════════════════════════════════╝
*/

(function() {
    'use strict';

    // =========================================================================
    // SECTION 1: CONFIGURATION
    // =========================================================================

    // SVG paths for button icons
    const SVG_PATH_CLOCK = "M14.97,16.95L10,13.87V7h2v5.76l4.03,2.49L14.97,16.95z M12,3c-4.96,0-9,4.04-9,9s4.04,9,9,9s9-4.04,9-9S16.96,3,12,3 M12,2c5.52,0,10,4.48,10,10s-4.48,10-10,10S2,17.52,2,12S6.48,2,12,2L12,2z";
    const SVG_PATH_CHECKMARK = "M9 16.17L4.83 12l-1.42 1.41L9 19 21 7l-1.41-1.41L9 16.17z";

    const COLOR_DEFAULT = 'rgba(0, 0, 0, 0.7)';
    const COLOR_IN_WATCH_LATER = 'rgba(0, 100, 0, 0.8)';
    const COLOR_ERROR = 'rgba(180, 0, 0, 0.8)';

    const TITLE_ADD = 'Add to Watch Later';
    const TITLE_REMOVE = 'In Watch Later (click to remove)';

    // =========================================================================
    // SECTION 2: CSS STYLES
    // =========================================================================

    function injectStyles() {
        const styleId = 'yt-wl-custom-styles';
        if (document.getElementById(styleId)) return;

        const css = `
            .yt-wl-custom-button {
                opacity: 0.75 !important;
                transition: opacity 0.15s ease, background-color 0.15s ease !important;
            }

            .yt-wl-custom-button:hover {
                opacity: 1 !important;
            }

            /* Button mirrored into the hover-preview overlay. Hidden until it is
               bound to a video, so it never shows as an orphan. */
            .yt-wl-custom-button[data-yt-wl-preview]:not([data-video-id]) {
                display: none !important;
            }
        `;

        const style = document.createElement('style');
        style.id = styleId;
        style.textContent = css;
        document.head.appendChild(style);
    }

    // =========================================================================
    // SECTION 3: AUTHENTICATION
    // =========================================================================

    /**
     * Generates SAPISIDHASH for YouTube API authentication.
     * This is the same authentication method YouTube uses internally.
     */
    async function getSApiSidHash(sapisid, origin) {
        async function sha1(str) {
            const buffer = new TextEncoder().encode(str);
            const hashBuffer = await window.crypto.subtle.digest('SHA-1', buffer);
            const hashArray = Array.from(new Uint8Array(hashBuffer));
            return hashArray.map(b => ('00' + b.toString(16)).slice(-2)).join('');
        }

        const timestamp = Date.now();
        const digest = await sha1(`${timestamp} ${sapisid} ${origin}`);
        return `${timestamp}_${digest}`;
    }

    function getSapisidCookie() {
        const cookies = document.cookie.split('; ');
        for (const cookie of cookies) {
            if (cookie.startsWith('SAPISID=')) {
                return cookie.substring(8);
            }
        }
        return null;
    }

    // =========================================================================
    // SECTION 4: YOUTUBE API
    // =========================================================================

    /**
     * Checks if a video is currently in the Watch Later playlist.
     */
    async function isVideoInWatchLater(videoId) {
        const sapisid = getSapisidCookie();
        if (!sapisid) return false;

        try {
            const sapisidhash = await getSApiSidHash(sapisid, window.origin);
            const response = await fetch(
                'https://www.youtube.com/youtubei/v1/playlist/get_add_to_playlist',
                {
                    method: 'POST',
                    headers: {
                        'Content-Type': 'application/json',
                        'Authorization': `SAPISIDHASH ${sapisidhash}`
                    },
                    body: JSON.stringify({
                        context: {
                            client: {
                                clientName: 'WEB',
                                clientVersion: window.ytcfg?.data_?.INNERTUBE_CLIENT_VERSION || '2.20231219.04.00'
                            }
                        },
                        excludeWatchLater: false,
                        videoIds: [videoId]
                    })
                }
            );

            if (!response.ok) return false;

            const json = await response.json();
            const playlists = json?.contents?.[0]?.addToPlaylistRenderer?.playlists;
            if (playlists) {
                const watchLater = playlists.find(p => p.playlistAddToOptionRenderer?.playlistId === 'WL');
                if (watchLater) {
                    return watchLater.playlistAddToOptionRenderer.containsSelectedVideos === 'ALL';
                }
            }
            return false;
        } catch {
            return false;
        }
    }

    /**
     * Adds or removes a video from Watch Later.
     */
    async function toggleWatchLater(videoId, isCurrentlyInWatchLater) {
        const sapisid = getSapisidCookie();
        if (!sapisid) return false;

        try {
            const sapisidhash = await getSApiSidHash(sapisid, window.origin);
            const actionObj = isCurrentlyInWatchLater
                ? { removedVideoId: videoId, action: 'ACTION_REMOVE_VIDEO_BY_VIDEO_ID' }
                : { addedVideoId: videoId, action: 'ACTION_ADD_VIDEO' };

            const response = await fetch(
                'https://www.youtube.com/youtubei/v1/browse/edit_playlist',
                {
                    method: 'POST',
                    headers: {
                        'Content-Type': 'application/json',
                        'Authorization': `SAPISIDHASH ${sapisidhash}`
                    },
                    body: JSON.stringify({
                        context: {
                            client: {
                                clientName: 'WEB',
                                clientVersion: window.ytcfg?.data_?.INNERTUBE_CLIENT_VERSION || '2.20231219.04.00'
                            }
                        },
                        actions: [actionObj],
                        playlistId: 'WL'
                    })
                }
            );

            return response.ok;
        } catch {
            return false;
        }
    }

    // =========================================================================
    // SECTION 5: VIDEO ID EXTRACTION
    // =========================================================================

    function videoIdFromHref(href) {
        if (!href) return null;
        const match = href.match(/[?&]v=([a-zA-Z0-9_-]{11})/);
        return match ? match[1] : null;
    }

    function extractVideoId(videoElement) {
        const videoLink = videoElement.querySelector('a[href*="/watch?v="]');
        return videoLink ? videoIdFromHref(videoLink.getAttribute('href')) : null;
    }

    // =========================================================================
    // SECTION 6: SHARED WATCH LATER STATE
    // =========================================================================
    //
    // A video can have more than one button at a time: the one on its thumbnail
    // and the one mirrored into the hover-preview overlay. All buttons for a
    // video share one state so a click on either keeps both in sync.

    const watchLaterState = new Map();     // videoId -> boolean
    const pendingStateLoads = new Map();   // videoId -> Promise<boolean>
    const buttonsByVideo = new Map();      // videoId -> Set<HTMLElement>

    function buttonsFor(videoId) {
        let set = buttonsByVideo.get(videoId);
        if (!set) {
            set = new Set();
            buttonsByVideo.set(videoId, set);
        }
        return set;
    }

    function paintButton(button, isInWL) {
        button.setAttribute('data-in-watch-later', isInWL.toString());
        button._ytWlPath.setAttribute('d', isInWL ? SVG_PATH_CHECKMARK : SVG_PATH_CLOCK);
        button.title = isInWL ? TITLE_REMOVE : TITLE_ADD;
        button.style.backgroundColor = isInWL ? COLOR_IN_WATCH_LATER : COLOR_DEFAULT;
    }

    function setVideoState(videoId, isInWL) {
        watchLaterState.set(videoId, isInWL);
        for (const button of buttonsFor(videoId)) {
            paintButton(button, isInWL);
        }
    }

    /**
     * Loads the Watch Later status for a video once, then fans it out to every
     * button bound to that video.
     */
    function ensureStateLoaded(videoId) {
        if (watchLaterState.has(videoId)) {
            return Promise.resolve(watchLaterState.get(videoId));
        }
        if (pendingStateLoads.has(videoId)) {
            return pendingStateLoads.get(videoId);
        }
        const promise = isVideoInWatchLater(videoId).then(isInWL => {
            pendingStateLoads.delete(videoId);
            setVideoState(videoId, isInWL);
            return isInWL;
        });
        pendingStateLoads.set(videoId, promise);
        return promise;
    }

    /**
     * Binds a button to a video. A button may be rebound (the preview button is
     * reused as YouTube swaps which video the overlay shows).
     */
    function bindButton(button, videoId) {
        const previous = button.getAttribute('data-video-id');
        if (previous === videoId) return;

        if (previous) buttonsFor(previous).delete(button);

        if (!videoId) {
            button.removeAttribute('data-video-id');
            button.setAttribute('data-in-watch-later', 'unknown');
            return;
        }

        button.setAttribute('data-video-id', videoId);
        buttonsFor(videoId).add(button);

        if (watchLaterState.has(videoId)) {
            paintButton(button, watchLaterState.get(videoId));
        } else {
            button.setAttribute('data-in-watch-later', 'unknown');
            paintButton(button, false);
            ensureStateLoaded(videoId);
        }
    }

    async function handleToggle(videoId) {
        const wasInWL = watchLaterState.get(videoId) === true;
        const newState = !wasInWL;

        // OPTIMISTIC UPDATE: change every button for this video immediately
        setVideoState(videoId, newState);

        const success = await toggleWatchLater(videoId, wasInWL);

        // Only revert if the API call failed
        if (!success) {
            setVideoState(videoId, wasInWL);

            // Flash red to indicate error
            for (const button of buttonsFor(videoId)) {
                button.style.backgroundColor = COLOR_ERROR;
            }
            setTimeout(() => {
                for (const button of buttonsFor(videoId)) {
                    button.style.backgroundColor = wasInWL ? COLOR_IN_WATCH_LATER : COLOR_DEFAULT;
                }
            }, 1500);
        }
    }

    // =========================================================================
    // SECTION 7: BUTTON CREATION
    // =========================================================================

    function createWatchLaterButton(videoId) {
        const container = document.createElement('div');
        container.className = 'yt-wl-custom-button';
        container.setAttribute('data-in-watch-later', 'unknown');

        container.style.cssText = `
            position: absolute;
            top: 8px;
            left: 8px;
            width: 36px;
            height: 36px;
            background-color: ${COLOR_DEFAULT};
            border-radius: 4px;
            cursor: pointer;
            display: flex;
            align-items: center;
            justify-content: center;
            z-index: 9999;
            pointer-events: auto;
            box-shadow: 0 1px 3px rgba(0,0,0,0.3);
        `;

        const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
        svg.setAttribute('viewBox', '0 0 24 24');
        svg.setAttribute('width', '22');
        svg.setAttribute('height', '22');
        svg.style.fill = 'white';
        svg.style.pointerEvents = 'none';

        const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
        path.setAttribute('d', SVG_PATH_CLOCK);
        svg.appendChild(path);
        container.appendChild(svg);
        container._ytWlPath = path;

        container.title = TITLE_ADD;

        // Prevent mousedown from triggering thumbnail highlight
        container.addEventListener('mousedown', (e) => {
            e.preventDefault();
            e.stopPropagation();
            e.stopImmediatePropagation();
        }, true);

        // Click handler. The button reads its video id at click time because the
        // preview button is rebound as the overlay changes videos.
        container.addEventListener('click', (e) => {
            // Stop ALL event propagation to prevent thumbnail highlight / navigation
            e.preventDefault();
            e.stopPropagation();
            e.stopImmediatePropagation();

            const currentVideoId = container.getAttribute('data-video-id');
            if (currentVideoId) handleToggle(currentVideoId);
        }, true);  // Use capture phase to intercept event early

        if (videoId) bindButton(container, videoId);

        return container;
    }

    // =========================================================================
    // SECTION 8: VIDEO PROCESSING
    // =========================================================================

    const processedElements = new Set();

    function ensurePositioned(container) {
        const style = window.getComputedStyle(container);
        if (style.position === 'static') {
            container.style.position = 'relative';
        }
    }

    function processVideoElement(videoElement) {
        if (videoElement.hasAttribute('data-yt-wl-processed')) return;

        const videoId = extractVideoId(videoElement);
        if (!videoId) return;

        // Find thumbnail container
        let container = videoElement.querySelector('.yt-lockup-view-model__content-image');
        if (!container) container = videoElement.querySelector('#thumbnail');
        if (!container) container = videoElement.querySelector('ytd-thumbnail');
        if (!container) container = videoElement.querySelector('a[href*="/watch"]');
        if (!container) return;

        videoElement.setAttribute('data-yt-wl-processed', 'true');
        processedElements.add(videoElement);

        ensurePositioned(container);
        // Confine the button's z-index to this thumbnail. Otherwise it competes
        // at page level and paints over YouTube's miniplayer and the search
        // dropdown, whose z-indexes (about 2000) are lower than the button's.
        container.style.setProperty('isolation', 'isolate');
        container.appendChild(createWatchLaterButton(videoId));
    }

    function scanForVideos() {
        if (window.location.pathname !== '/feed/subscriptions') return;

        document.querySelectorAll('ytd-rich-item-renderer').forEach(element => {
            processVideoElement(element);
        });

        attachPreviewMirror();
    }

    // =========================================================================
    // SECTION 9: HOVER-PREVIEW MIRROR
    // =========================================================================
    //
    // When you hover a thumbnail, YouTube does not play the video inside the
    // thumbnail. It positions ONE shared <ytd-video-preview> element (living in
    // #preview, outside the feed items) on top of the hovered thumbnail. That
    // overlay paints above the thumbnail's button, so the button appears to
    // vanish. The fix: keep a single button inside the preview element and keep
    // it bound to whichever video the preview is currently showing.

    let lastHoveredVideoId = null;
    let previewElement = null;
    let previewButton = null;
    let previewSyncScheduled = false;

    function trackHoveredVideo(e) {
        const target = e.target;
        if (!target || typeof target.closest !== 'function') return;
        const item = target.closest('ytd-rich-item-renderer');
        if (!item) return;
        const videoId = extractVideoId(item);
        if (videoId) lastHoveredVideoId = videoId;
    }

    function getPreviewVideoId(preview) {
        // Preferred: the preview's own link to the video it is showing
        const link = preview.querySelector('a[href*="watch?v="]');
        const fromLink = link ? videoIdFromHref(link.getAttribute('href')) : null;
        if (fromLink) return fromLink;

        // Fallback: the feed item the mouse most recently entered
        return lastHoveredVideoId;
    }

    function syncPreviewButton() {
        previewSyncScheduled = false;
        if (!previewElement || !previewElement.isConnected) {
            previewElement = null;
            return;
        }

        if (!previewButton || !previewButton.isConnected) {
            previewButton = createWatchLaterButton(null);
            previewButton.setAttribute('data-yt-wl-preview', 'true');
            ensurePositioned(previewElement);
            previewElement.appendChild(previewButton);
        }

        // The preview element persists across YouTube's in-page navigation.
        // Only show our button in it on the subscriptions feed; elsewhere the
        // preview already has YouTube's own Watch Later control.
        const onSubscriptions = window.location.pathname === '/feed/subscriptions';
        bindButton(previewButton, onSubscriptions ? getPreviewVideoId(previewElement) : null);
    }

    function schedulePreviewSync() {
        if (previewSyncScheduled) return;
        previewSyncScheduled = true;
        // Coalesce bursts of mutations (YouTube rewrites the preview heavily)
        setTimeout(syncPreviewButton, 0);
    }

    function attachPreviewMirror() {
        const preview = document.querySelector('ytd-video-preview');
        if (!preview || preview === previewElement) return;

        previewElement = preview;
        previewButton = null;

        const observer = new MutationObserver((mutations) => {
            for (const mutation of mutations) {
                // Ignore changes we made to our own button
                const target = mutation.target;
                if (target && typeof target.closest === 'function' && target.closest('.yt-wl-custom-button')) continue;
                schedulePreviewSync();
                return;
            }
        });
        observer.observe(preview, {
            attributes: true,
            childList: true,
            subtree: true
        });

        schedulePreviewSync();
    }

    // =========================================================================
    // SECTION 10: PAGE OBSERVATION
    // =========================================================================

    function setupObserver() {
        const observer = new MutationObserver((mutations) => {
            if (window.location.pathname !== '/feed/subscriptions') return;

            let shouldScan = false;
            for (const mutation of mutations) {
                for (const node of mutation.addedNodes) {
                    if (node.nodeType === Node.ELEMENT_NODE) {
                        if (node.tagName === 'YTD-RICH-ITEM-RENDERER' ||
                            node.tagName === 'YTD-VIDEO-PREVIEW' ||
                            node.querySelector?.('ytd-rich-item-renderer, ytd-video-preview')) {
                            shouldScan = true;
                            break;
                        }
                    }
                }
                if (shouldScan) break;
            }

            if (shouldScan) {
                clearTimeout(window._ytWLScanTimeout);
                window._ytWLScanTimeout = setTimeout(scanForVideos, 200);
            }
        });

        observer.observe(document.querySelector('ytd-app') || document.body, {
            childList: true,
            subtree: true
        });

        // Remember which feed item the mouse is over, as a fallback for
        // identifying the video shown in the hover preview.
        document.addEventListener('mouseover', trackHoveredVideo, true);
    }

    function setupNavigationListener() {
        const originalPushState = history.pushState;
        history.pushState = function(...args) {
            originalPushState.apply(this, args);
            handleNavigation();
        };

        const originalReplaceState = history.replaceState;
        history.replaceState = function(...args) {
            originalReplaceState.apply(this, args);
            handleNavigation();
        };

        window.addEventListener('popstate', handleNavigation);

        function handleNavigation() {
            processedElements.clear();
            setTimeout(scanForVideos, 500);
        }
    }

    // =========================================================================
    // SECTION 11: INITIALIZATION
    // =========================================================================

    function init() {
        injectStyles();
        setupObserver();
        setupNavigationListener();
        scanForVideos();
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', init);
    } else {
        init();
    }

})();
