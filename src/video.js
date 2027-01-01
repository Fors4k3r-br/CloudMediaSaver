import { background, workerPlugin } from './workerBridge.js';
import { registerPlugin } from '@capacitor/core';

export const video = background
  ? {
      ...workerPlugin(['motionInput', 'compress', 'read', 'remove', 'audioDelay', 'connection', 'cancel']),
      async addListener(name, cb) {
        globalThis.cmsEvent = (event, data) => {
          if (event === 'video') cb(data);
        };
      },
    }
  : registerPlugin('CpsVideo');

/** Fonte lida em partes: tem size e slice(), como um Blob. */
export const source = (uri, size) => ({
  size,
  async slice(start, end) {
    const { base64 } = await video.read({ uri, offset: start, length: end - start });
    return new Blob([Uint8Array.from(atob(base64), (c) => c.charCodeAt(0))]);
  },
});
