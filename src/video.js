import { registerPlugin } from '@capacitor/core';

export const video = registerPlugin('CpsVideo');

/** Fonte lida em partes: tem size e slice(), como um Blob. */
export const source = (uri, size) => ({
  size,
  async slice(start, end) {
    const { base64 } = await video.read({ uri, offset: start, length: end - start });
    return new Blob([Uint8Array.from(atob(base64), c => c.charCodeAt(0))]);
  }
});
